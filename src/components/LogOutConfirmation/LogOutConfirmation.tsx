import { useRef, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Button } from "../ui/button";
import { useAuthServiceContext } from "../../services";
import { abandonThen, hasUnsavedWork } from "../../hooks/useLeaveGuard";

interface LogOutConfirmationProps {
  /**
 * The control that opens it, rendered as the trigger - a nav row and a card footer button look
 * nothing alike and both are correct.
 *
 * Omit it when the caller already owns its control and drives `open` itself, which is the case
 * for the sidebar: its rows are built from data with an `onClick`, not from JSX a trigger could
 * wrap.
 */
  children?: ReactNode;
  /** Applied to the trigger. */
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * One confirmation behind every way out of the product.
 *
 * There were two: the nav row signed out on the first click while the profile card asked first, both
 * visible on the same screen and both named "Log Out". Someone who learned from one that signing out
 * is confirmed could lose their session without warning from the other - and getting back in needs a
 * fresh emailed code.
 *
 * Shared rather than copied so the two cannot drift apart again, which is how they got here.
 */
export const LogOutConfirmation = ({
  children,
  className,
  open,
  onOpenChange,
}: LogOutConfirmationProps) => {
  const { actingAs, logout, logoutEverywhere, canSignOutEverywhere } = useAuthServiceContext();
  // Signing out with unsaved choices on the page asks once, here in front, before the session ends.
  const [warned, setWarned] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const pending = useRef(false);
  const logOut = () => (hasUnsavedWork() && !warned ? setWarned(true) : abandonThen(logout));
  const signOutEverywhere = async () => {
    if (pending.current || !canSignOutEverywhere) return;
    if (hasUnsavedWork() && !warned) {
      setWarned(true);
      return;
    }
    pending.current = true;
    setSigningOut(true);
    setUnconfirmed(false);
    try {
      setUnconfirmed(!(await logoutEverywhere(abandonThen)));
    } finally {
      pending.current = false;
      setSigningOut(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next) { setWarned(false); setUnconfirmed(false); }
      onOpenChange?.(next);
    }}>
      {children === undefined ? null : (
        <DialogTrigger className={className}>{children}</DialogTrigger>
      )}

      <DialogContent
        showCloseButton={!signingOut}
        onEscapeKeyDown={(event) => { if (pending.current) event.preventDefault(); }}
        onInteractOutside={(event) => { if (pending.current) event.preventDefault(); }}
      >
        <DialogHeader className="text-start">
          <DialogTitle>Do you want to log out?</DialogTitle>
          <DialogDescription>
            {actingAs ? "Log Out closes the record you’re viewing and signs you out of this site." : "Log Out signs you out of this site."}
            {!canSignOutEverywhere && " You’ll stay signed in on other Akashic sites."}
          </DialogDescription>
          {canSignOutEverywhere && (
            <p className="text-sm text-secondary">
              Choose Sign out everywhere to sign out of all Akashic sites. This can take up to an hour on other devices.
            </p>
          )}
          {warned ? <p role="alert">Your choices on this page are not saved. If you log out now, they will be lost.</p> : null}
          {unconfirmed && <p role="alert">We couldn’t confirm you signed out everywhere. Try again or sign out of this site.</p>}
        </DialogHeader>

        <DialogFooter>
          {/*
            Staying is the safe outcome, so it is the one that closes the dialog on its own and needs
            no handler to be correct.
          */}
          <DialogClose asChild>
            {/* AMBER, because this is the SAFE half of a destructive confirm. Red would put the safe
                choice in the danger colour and blue would make backing out look like the primary act;
                the standard calls amber "a state or a non-primary act", which is exactly this. */}
            <Button className="btn btn-amber" disabled={signingOut}>Stay Logged In</Button>
          </DialogClose>
          <Button className="btn btn-red-ghost" onClick={logOut} disabled={signingOut}>
            {warned ? "Log out without saving" : "Log Out"}
          </Button>
          {canSignOutEverywhere && (
            <Button className="btn btn-red-ghost" onClick={() => void signOutEverywhere()} disabled={signingOut}>
              {signingOut ? "Signing out everywhere…" : warned ? "Sign out everywhere without saving" : "Sign out everywhere"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LogOutConfirmation;
