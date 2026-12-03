export const MAX_GPX_BYTES = 25 * 1024 * 1024;
export const CLOUD_PAGE_SIZE = 30;

export type CloudFile = {
    id: string;
    title: string;
    current_revision_id: string;
    updated_at: string;
};
export type CloudRevision = { id: string; object_path: string; byte_size: number };
export type Reservation = {
    file_id: string;
    revision_id: string;
    bucket_id: string;
    object_path: string;
};
export type CloudLink = { ownerId: string; fileId: string; revisionId: string };
export type CloudGateway = {
    userId(): string | null;
    reserve(input: {
        fileId: string | null;
        expectedRevisionId: string | null;
        title: string;
        summary: Record<string, unknown>;
    }): Promise<Reservation>;
    upload(reservation: Reservation, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
    complete(revisionId: string): Promise<void>;
    discard(reservation: Reservation): Promise<void>;
    file(id: string): Promise<CloudFile>;
    revision(fileId: string, revisionId: string): Promise<CloudRevision>;
    download(path: string): Promise<Blob>;
};

export class CloudError extends Error {
    constructor(
        message: string,
        readonly code?: string
    ) {
        super(message);
        this.name = 'CloudError';
    }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Local document -> cloud identity only. GPX bytes and auth tokens are never stored here. */
export class CloudLinks {
    private links: Record<string, CloudLink | null> = {};
    private key: string;
    constructor(
        project: string,
        private storage?: Pick<Storage, 'getItem' | 'setItem'>,
        private changed?: () => void
    ) {
        this.key = `gpxstudio:cloud-links:v1:${project}`;
        try {
            const parsed: unknown = JSON.parse(storage?.getItem(this.key) ?? '{}');
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                for (const [id, value] of Object.entries(parsed)) {
                    if (!uuid.test(id)) continue;
                    if (value === null) {
                        this.links[id] = null;
                        continue;
                    }
                    if (!value || typeof value !== 'object') continue;
                    const link = value as CloudLink;
                    if (
                        [link.ownerId, link.fileId, link.revisionId].every(
                            (v) => typeof v === 'string' && uuid.test(v)
                        )
                    ) {
                        this.links[id] = link;
                    }
                }
            }
        } catch {
            /* Local storage can be unavailable; in-memory links still work. */
        }
    }
    get(localId: string): CloudLink | undefined {
        return this.links[localId] ?? undefined;
    }
    isDetached(localId: string): boolean {
        return this.links[localId] === null;
    }
    forgetFile(fileId: string, ownerId: string): void {
        for (const [id, link] of Object.entries(this.links))
            if (link?.fileId === fileId && link.ownerId === ownerId) this.links[id] = null;
        this.changed?.();
        try {
            this.storage?.setItem(this.key, JSON.stringify(this.links));
        } catch {
            /* Optional persistence. */
        }
    }
    remember(localId: string, link: CloudLink): boolean {
        this.links[localId] = link;
        this.changed?.();
        try {
            if (!this.storage) return false;
            this.storage.setItem(this.key, JSON.stringify(this.links));
            return true;
        } catch {
            return false;
        }
    }
}

function identity(gateway: CloudGateway): { id: string; check: () => void } {
    const id = gateway.userId();
    if (!id) throw new CloudError('Sign in before using cloud files.');
    return {
        id,
        check() {
            if (gateway.userId() !== id) {
                throw new CloudError(
                    'The signed-in account changed. Your local draft has been kept.',
                    'ACCOUNT_CHANGED'
                );
            }
        },
    };
}

export async function saveCloudDraft(
    gateway: CloudGateway,
    links: CloudLinks,
    draft: {
        localId: string;
        title: string;
        bytes: Uint8Array<ArrayBuffer>;
        summary?: Record<string, unknown>;
    }
): Promise<{ link: CloudLink; persisted: boolean }> {
    const user = identity(gateway);
    const previous = links.get(draft.localId);
    if (previous && previous.ownerId !== user.id) {
        throw new CloudError(
            'This draft is linked to another account. Sign in to that account, or use a separate unlinked local draft.'
        );
    }
    if (draft.bytes.byteLength === 0 || draft.bytes.byteLength > MAX_GPX_BYTES) {
        throw new CloudError('Choose a GPX file between 1 byte and 25 MiB.');
    }
    const title = draft.title.trim() || 'Untitled track';
    if (title.length > 160)
        throw new CloudError('The track title must be 160 characters or fewer.');
    let reservation: Reservation;
    try {
        reservation = await gateway.reserve({
            fileId: previous?.fileId ?? null,
            expectedRevisionId: previous?.revisionId ?? null,
            title,
            summary: draft.summary ?? {},
        });
    } catch (error) {
        throw saveError(error);
    }
    user.check();
    try {
        await gateway.upload(reservation, draft.bytes);
    } catch (error) {
        if (gateway.userId() === user.id) await gateway.discard(reservation).catch(() => {});
        throw saveError(error);
    }
    user.check();
    try {
        try {
            await gateway.complete(reservation.revision_id);
        } catch (error) {
            // A lost response may follow a committed save. Retrying this exact ID is idempotent.
            if (error instanceof CloudError && error.code) throw error;
            user.check();
            await gateway.complete(reservation.revision_id);
        }
    } catch (error) {
        // SQL errors are definitive. A network failure is ambiguous: leave the upload intact.
        if (error instanceof CloudError && error.code && gateway.userId() === user.id) {
            await gateway.discard(reservation).catch(() => {});
        }
        throw saveError(error);
    }
    user.check();
    const link = {
        ownerId: user.id,
        fileId: reservation.file_id,
        revisionId: reservation.revision_id,
    };
    return { link, persisted: links.remember(draft.localId, link) };
}

function saveError(error: unknown): Error {
    if (error instanceof CloudError && error.code === '40001') {
        return new CloudError(
            'A newer cloud revision exists. Your local draft is safe. Open the cloud version as a new local copy before deciding what to keep.',
            '40001'
        );
    }
    return error instanceof Error
        ? error
        : new CloudError('The cloud request failed. Your local draft has been kept.');
}

/** Always imports a new local document; it never replaces an existing draft. */
export async function openCloudFile(
    gateway: CloudGateway,
    links: CloudLinks,
    fileId: string,
    importFile: (data: Uint8Array<ArrayBuffer>, title: string) => Promise<string[]>
): Promise<{ localId: string; persisted: boolean }> {
    const user = identity(gateway);
    const file = await gateway.file(fileId);
    user.check();
    const revision = await gateway.revision(file.id, file.current_revision_id);
    user.check();
    if (
        revision.id !== file.current_revision_id ||
        revision.byte_size > MAX_GPX_BYTES ||
        revision.byte_size < 1
    ) {
        throw new CloudError('The saved GPX revision is unavailable or exceeds the file limit.');
    }
    const blob = await gateway.download(revision.object_path);
    user.check();
    if (blob.size === 0 || blob.size > MAX_GPX_BYTES)
        throw new CloudError('The saved GPX file is empty or too large.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    user.check();
    const ids = await importFile(bytes, file.title);
    user.check();
    if (ids.length !== 1)
        throw new CloudError(
            'The GPX file could not be opened as a document. Existing drafts have been kept.'
        );
    return {
        localId: ids[0],
        persisted: links.remember(ids[0], {
            ownerId: user.id,
            fileId: file.id,
            revisionId: revision.id,
        }),
    };
}
