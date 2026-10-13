import { useState } from "react";
import { useLocation } from "react-router-dom";
import { Card } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { environment } from "../../environments/environment.ts";
import { parseAcceptInviteParams } from "./acceptInviteParams";
import { akashicFetch } from "../../config/clientManifest";

type Status = "ready" | "working" | "accepted" | "invalid" | "failed";

// S1b (client half) - the emailed accept link.
//
// THIS PAGE IS UNAUTHENTICATED BY DESIGN, and that is the whole point of the slice: the invitee
// has no Akashic account yet. Accepting is what CREATES one. So it is mounted as a PUBLIC route
// alongside /login - before RequireAuth - and it must never touch an authed service, or the
// app-wrapping provider gate would bounce it to /login and the invitation would be unusable.
//
// It calls the endpoint with a bare fetch rather than the shared HttpService for exactly that
// reason: the shared client attaches a session and an acting-as header, and there is no session
// here. (HttpService's own bypassAuth exists for this shape, but it lives behind a provider this
// page renders outside of.)
//
// ACCEPTING CLAIMS THE IDENTITY; IT DOES NOT GRANT ACCESS. The server carries the membership
// state forward unchanged - the patient's approval and the practitioner's BAA still gate the chart.
// The copy below says so, because "you're on the team" here would be a false promise.
export const AcceptCareTeamInvitePage = () => {
  const { search } = useLocation();
  const params = parseAcceptInviteParams(search);
  const [status, setStatus] = useState<Status>(params.ok ? "ready" : "invalid");

  const accept = async () => {
    if (!params.ok) return;
    setStatus("working");
    try {
      const response = await akashicFetch(`${environment.fhirClinicalApi}/collaboration-team-external-invite-accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: params.token, email: params.email }),
      });
      // The server returns ONE indistinguishable failure for unknown/wrong-token/expired, on
      // purpose - telling them apart would let an unauthenticated prober learn which addresses were
      // ever invited. So this must NOT try to explain why; it shows the same message the server's
      // single failure reason implies.
      setStatus(response.ok ? "accepted" : "invalid");
    } catch {
      // A network/transport failure IS distinguishable from a refusal and must not be reported as
      // an invalid link - that would send someone chasing a lost invitation that is actually fine.
      setStatus("failed");
    }
  };

  return (
    <div className="p-6 flex justify-center">
      {/* NO `space-y-*` HERE. The Card primitive is `flex flex-col gap-6`, and a `space-y-4` on the
          same element does NOT replace that gap - flex `gap` and sibling `margin-top` both apply, so
          the two ADD. This card carried `space-y-4` and measured 40px (24 + 16) between the h1 and its
          own first sentence, against 12px between the sentences below it: the largest gap on the card
          separated the title from the copy explaining it, and the heading read as a page banner rather
          than as the card's first line. The primitive's own 24px is the house value - let it stand. */}
      <Card className="p-6 max-w-lg">
        <h1 className="text-lg font-bold">Join a patient's care team</h1>

        {status === "invalid" && (
          <div className="space-y-2">
            <p>This invitation link is not valid. It may have already been used, or it may have expired.</p>
            <p className="text-sm">
              Ask whoever invited you to send a new one — invitations can be re-sent.
            </p>
          </div>
        )}

        {status === "failed" && (
          <div className="space-y-2">
            <p className="text-destructive">We could not reach Akashic just now.</p>
            <p className="text-sm">Your invitation is still valid — please try again in a moment.</p>
            <Button onClick={() => void accept()}>Try again</Button>
          </div>
        )}

        {(status === "ready" || status === "working") && (
          <div className="space-y-3">
            <p>
              You have been invited to collaborate on a patient's care. Accepting creates your free
              Akashic account for <span className="font-bold">{params.ok ? params.email : ""}</span>.
            </p>
            {/* Accepting is identity, not access — say so plainly rather than implying they are in. */}
            <p className="text-sm">
              This confirms who you are. You will not see the patient's record until they approve you
              and you have signed a business associate agreement.
            </p>
            <Button className="btn btn-green" disabled={status === "working"} onClick={() => void accept()}>
              {status === "working" ? "Accepting…" : "Accept invitation"}
            </Button>
          </div>
        )}

        {status === "accepted" && (
          <div className="space-y-2">
            <p className="font-bold">Your account is ready.</p>
            <p>
              Sign in with <span className="font-bold">{params.ok ? params.email : ""}</span> to
              see this invitation. The patient still needs to approve your access, and you will be
              asked to sign a business associate agreement before you can view their record.
            </p>
            <Button onClick={() => { window.location.href = "/login"; }}>Go to sign in</Button>
          </div>
        )}
      </Card>
    </div>
  );
};

export default AcceptCareTeamInvitePage;
