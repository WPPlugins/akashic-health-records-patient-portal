import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Megaphone, Plus, AlertTriangle } from 'lucide-react';
import { useCampaignServiceContext, type Campaign } from '../../../services/CampaignService';
import { describeCampaign, isCancellable, NOT_CONFIGURED_COPY, CAMPAIGN_TONE_PILL as TONE_CLASS } from './campaignStatus';
import { readRefusal } from './campaignRefusal';
import CampaignConfirmDialog, { cancelConfirmation } from './CampaignConfirmDialog';
import { HttpError } from '../../../services/HttpService';
import { environment } from '../../../environments/environment';
import { Badge } from '../../../components/ui/badge';
import { Card } from '../../../components/ui/card';
import { Skeleton } from '../../../components/ui/skeleton';

//
// S4d Phase 2 - the first screen that makes the campaign platform exist for a practice.
//
// The server half (entity, audience resolution, batched fan-out, quiet hours, per-send claims, the
// scheduled sweep, per-org sending identity) has been deployed for days with NO way to reach it.
//
// THE ONE THING THIS SCREEN MUST NOT DO IS LOOK CALM WHEN A CAMPAIGN IS STUCK. Proven live on
// staging: a campaign with no verified sending domain sits in `sending` and the sweep refuses it
// every 15 minutes, logging where only an engineer looks. `describeCampaign` puts that in front of
// the practice, and this page renders the FIX beside it.
//


export default function CampaignsPage() {
    const navigate = useNavigate();
    const { listCampaigns, cancelCampaign } = useCampaignServiceContext();

    const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [cancelling, setCancelling] = useState<Campaign | null>(null);

    const load = useCallback(async () => {
        setError(null);
        try {
            const res = await listCampaigns();
            setCampaigns(res.campaigns ?? []);
        } catch {
            // A LOAD FAILURE MUST NOT RENDER AS "no campaigns". An empty list is a factual claim
            // about the practice's data; a refusal or an outage is not.
            //
            setCampaigns(null);
            setError('We could not load your campaigns. Please try again.');
        }
    }, [listCampaigns]);

    useEffect(() => { void load(); }, [load]);

    const onCancel = useCallback(async (campaignId: string) => {
        if (environment.inSandboxMode) return;
        setBusyId(campaignId);
        try {
            await cancelCampaign(campaignId);
            await load();
        } catch (error) {
            if (error instanceof HttpError && error.status === 409) {
                // The campaign moved on (it finished or was already stopped), so show where it is now.
                await load();
                setError(readRefusal(error).message);
            } else {
                setError('We could not cancel that campaign. Please try again.');
            }
        } finally {
            setBusyId(null);
        }
    }, [cancelCampaign, load]);

    return (
        <div className="p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                    <Megaphone className="w-6 h-6 shrink-0" />
                    <div>
                        <h1 className="ak-page-title">Campaigns</h1>
                        <p className="ak-page-title__sub">
                            Marketing messages to patients who have opted in.
                        </p>
                    </div>
                </div>
                <button type="button" className="btn btn-blue shrink-0" disabled={environment.inSandboxMode} onClick={() => navigate('/dashboard/campaigns/new')}>
                    <Plus className="w-4 h-4" /> New campaign
                </button>
            </div>

            <div className="ak-page-body">
            {error && (
                <div className="ak-notice ak-notice--error" role="alert">
                    {error}
                    {campaigns === null && (
                        <>
                            {' '}
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void load()}>Try again</button>
                        </>
                    )}
                </div>
            )}

            {campaigns === null && !error && (
                <div className="space-y-3">
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                </div>
            )}

            {campaigns !== null && campaigns.length === 0 && (
                <div className="ak-empty">
                    <Megaphone className="w-8 h-8 mx-auto" />
                    <p className="ak-empty__title">No campaigns yet</p>
                    <p className="ak-empty__description">
                        Campaigns go only to patients who have opted in to marketing messages.
                    </p>
                </div>
            )}

            {campaigns !== null && campaigns.length > 0 && (
            <div className="ak-card-list">
            {campaigns.map((campaign) => {
                const state = describeCampaign(campaign);
                const blocked = campaign.notConfigured ? NOT_CONFIGURED_COPY[campaign.notConfigured] : null;

                return (
                    <Card key={campaign.campaignId}>
                        <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <h3 className="ak-card__title truncate">{campaign.name}</h3>
                                    <Badge className={TONE_CLASS[state.tone]}>{state.label}</Badge>
                                </div>
                                <p className="ak-card__meta">{state.detail}</p>
                                <p className="ak-card__meta">{campaign.subject}</p>
                            </div>
                            <div className="flex shrink-0 gap-2">
                                <button
                                    type="button"
                                    className="btn btn-blue-ghost"
                                    onClick={() => navigate('/dashboard/campaigns/' + campaign.campaignId)}
                                >
                                    Open
                                </button>
                                {isCancellable(campaign) && (
                                    <button
                                        type="button"
                                        className="btn btn-red"
                                        disabled={environment.inSandboxMode || busyId === campaign.campaignId}
                                        onClick={() => setCancelling(campaign)}
                                    >
                                        Cancel
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* 🚨 THE FIX, NEXT TO THE FAULT. A practice told only "cannot send" can do nothing
                            with that — and this is the state they hit FIRST, before any campaign has ever
                            gone out. */}
                        {blocked && (
                            <div className="ak-notice mt-3 flex">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                <div>
                                    <strong className="block">{blocked.title}</strong>
                                    <span className="block">{blocked.fix}</span>
                                </div>
                            </div>
                        )}
                    </Card>
                );
            })}
            </div>
            )}

            <CampaignConfirmDialog
                confirmation={cancelling ? cancelConfirmation(cancelling) : null}
                onConfirm={() => { if (cancelling) void onCancel(cancelling.campaignId); }}
                onKeep={() => setCancelling(null)}
            />
            </div>
        </div>
    );
}
