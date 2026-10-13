import { useCallback } from 'react';
import { useHttpService } from './HttpService.tsx';
import { environment } from '../environments/environment.ts';
import type { AgreementBlock } from '../components/FirstSignInGate/agreementCopy.ts';

/**
 * The organization BAA Akashic has published and holds in force. Once there is one, it is the text the
 * practice reads and the version it signs; the server refuses any other (409 missing-version /
 * stale-version). Null before the first publication, when the S3 template is still the agreement.
 */
export interface PublishedBaaDocument {
    version: string;
    title: string;
    blocks: AgreementBlock[];
}

export interface BaaRecord {
    // follow-on (Spencer 2026-08-02): a BAA is never REVOKED - "once a BAA is signed it's
    // signed". A later executed agreement SUPERSEDES it and the old one is retired. `revoked` is removed
    // rather than left unused: a dead option on a compliance record gets read as permission.
    // `status` is the agreement currently IN FORCE; `pending` is a custom BAA awaiting our
    // counter-signature, which deliberately does NOT displace it.
    status: 'pending' | 'active' | 'superseded' | null;
    pending?: {
        type: string;
        signedAt: string;
        signedBy: { name: string; title: string; orgName: string };
        documentKey: string;
        /**
         * A link to the document the practice actually sent.
         *
         * Absent when the presign failed -- the submission is still real and still reported, because a
         * link that could not be minted must not hide the fact that something is awaiting
         * counter-signature.
         */
        documentUrl?: string;
    };
    type?: 'default' | 'custom';
    signedAt?: string;
    signedBy?: {
        name: string;
        title: string;
        orgName: string;
    };
    documentKey?: string;
    pdfTemplateUrl?: string;
    htmlTemplateUrl?: string;
    downloadUrl?: string;
    activatedAt?: string;
    /** The published agreement in force, or null before the first publication. */
    document?: PublishedBaaDocument | null;
    /** The version the agreement in force was signed at; absent for one signed on the template. */
    documentVersion?: string;
}

/**
 * - THE SIGNING-AUTHORITY ATTESTATION, and it is a SECOND claim, not the owner one repeated.
 *
 * - at owner designation: *"I am a direct representative of this organization"* - that is MEMBERSHIP.
 * - here, at signature: *"I am authorized by this covered entity to bind it"* - that is the claim with
 * legal weight on a BAA, and a person can honestly be staff without holding it.
 *
 * The version is sent, never the text. The server owns the wording and stores its own copy on the
 * executed agreement - a client that sent the text could claim the signer agreed to something else.
 * And WHO attested is never sent: the server takes it from the token.
 */
export interface BaaSigningAttestation {
    statementVersion: string;
}

/** The wording the signer must be shown. Mirrors the server constant; a signature is refused if the
 * version does not match, which is what stops a stale tab attesting to superseded text. */
export const BAA_SIGNING_ATTESTATION = {
    version: 'v1',
    // WORD FOR WORD WHAT THE SERVER STORES (`utils/baaSigningAuthority.ts`). This is the sentence the
    // sign modal renders, and the server writes its own copy onto the executed agreement - so the evidence
    // is exactly what the signer read. Changing either side alone makes the record misrepresent what was
    // shown, which is worse than having no record because it looks like one.
    text:
        'I am authorized to sign this agreement on behalf of the organization, and I understand '
        + 'this constitutes a legally binding electronic signature.',
} as const;

export interface SignBaaRequest {
    signerName: string;
    signerTitle: string;
    orgName: string;
    orgAddress: string;
    orgPhone: string;
    signingAttestation?: BaaSigningAttestation;
    /** The published version the signer was shown; omitted before the first publication. */
    documentVersion?: string;
}

/**
 * Uploading a custom agreement introduces it exactly as signing the default one does, so the same
 * claim is required -- and required here rather than optional, unlike the inherited field. The
 * server refuses an upload without it, and inheriting it as optional is what let this path compile
 * while sending nothing.
 */
export interface UploadBaaRequest extends SignBaaRequest {
    fileName: string;
    signingAttestation: BaaSigningAttestation;
}

const BAA_BASE = `${environment.fhirBaseApi}/Organization/baa`;

/**
 * One retired agreement, as the practice's own history route returns it.
 *
 * NO ORGANISATION IS SENT OR RETURNED. The route takes the organisation from the authorizer, so a
 * practice can only ever read its own -- which is why this shape carries no org id to pass around.
 */
export interface BaaHistoryEntry {
    status: 'active' | 'superseded' | 'pending';
    type?: 'default' | 'custom';
    signedAt: string;
    signedBy?: { name?: string; title?: string; orgName?: string; orgAddress?: string };
    supersededAt?: string;
    supersededBySignedAt?: string;
    counterSignedAt?: string;
    counterSignedBy?: { name?: string; title?: string };
    /** Present only on a row rebuilt after the fact, never on one written by a signature. */
    reconstruction?: { reconstructedAt: string; reconstructedBy: string; basis: string };
    /** Absent when the document could not be signed for; the agreement is still part of the record. */
    documentUrl?: string;
}

export const useBAAService = () => {
    const { get, post } = useHttpService();

    /**
     * Every agreement this practice has executed and retired.
     *
     * THE PROMISE THIS SERVES is the one the replace screen makes in its own words: a replaced
     * agreement "remains readable, with the date it was replaced". Until this route existed there was
     * nowhere it remained readable to the practice -- only Akashic staff could see it, through the
     * internal console.
     */
    const getBaaHistory = useCallback(async (): Promise<BaaHistoryEntry[]> => {
        const response = await get<{ history?: BaaHistoryEntry[] }>(`${BAA_BASE}/history`);
        return response?.history ?? [];
    }, [get]);

    /**
     * Take back a custom agreement Akashic has not counter-signed.
     *
     * The server refuses two ways and they mean different things: `nothing-pending` (there was nothing
     * to take back) and `already-counter-signed` (it was executed before the withdrawal landed, and is
     * now the agreement in force). Callers must not collapse them -- a practice told the first would
     * conclude the withdrawal worked.
     */
    const withdrawPendingBaa = useCallback(async (): Promise<void> => {
        await post(`${BAA_BASE}/withdraw`, {});
    }, [post]);

    const getBaa = useCallback(async (): Promise<BaaRecord> => {
        return get<BaaRecord>(BAA_BASE);
    }, [get]);

    const signBaa = useCallback(async (
        body: SignBaaRequest,
    ): Promise<{ status: 'active'; signedAt: string; documentKey: string }> => {
        return post<{ status: 'active'; signedAt: string; documentKey: string }>(
            `${BAA_BASE}/sign`,
            body,
        );
    }, [post]);

    const requestUpload = useCallback(async (
        body: UploadBaaRequest,
    ): Promise<{ uploadUrl: string; documentKey: string }> => {
        return post<{ uploadUrl: string; documentKey: string }>(
            `${BAA_BASE}/upload`,
            body,
        );
    }, [post]);

    const uploadToS3 = useCallback(async (uploadUrl: string, file: File): Promise<void> => {
        const response = await fetch(uploadUrl, {
            method: 'PUT',
            body: file,
            headers: { 'Content-Type': 'application/pdf' },
        });
        if (!response.ok) {
            throw new Error(`Upload failed: ${response.status} ${response.statusText}`);
        }
    }, []);

    return { getBaa, getBaaHistory, withdrawPendingBaa, signBaa, requestUpload, uploadToS3 };
};
