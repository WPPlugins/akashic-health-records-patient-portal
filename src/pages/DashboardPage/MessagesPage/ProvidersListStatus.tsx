import { MessageSquareText } from "lucide-react";
import { EmptyState } from "../../../components/ui/empty-state";
import { Button } from "../../../components/ui/button";

interface Props {
  /** A read behind the list failed, so an empty list is unknown. */
  failed: boolean;
  /** A read behind the list has not answered yet. */
  loading: boolean;
  searchTerm: string;
  onRetry: () => void;
  /** The patient belongs to no practice, so there is no one to list. */
  noPractice?: boolean;
}

export const NO_PRACTICE_WORDS = "You are not with a practice on Akashic yet, so there is no one to message here.";

/** What an empty Providers list says: failed, still loading, no match, or truly none. */
export const ProvidersListStatus = ({ failed, loading, searchTerm, onRetry, noPractice }: Props) => {
  if (failed) {
    return (
      <div className="my-auto pt-[100px] text-center" role="alert">
        <p className="text-sm">We could not load your practices and providers. Try again.</p>
        <Button variant="outline" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  if (loading) {
    return <p className="my-auto pt-[100px] text-center text-sm text-muted-foreground">Loading your providers…</p>;
  }

  return (
    // The shared empty state, matching the conversations panel on the same screen.
    <div className="my-auto pt-[100px]">
      <EmptyState
        icon={MessageSquareText}
        title={searchTerm ? "No matching organizations" : noPractice ? "No practice yet" : "No organizations available"}
        description={searchTerm
          ? "Try a different search term"
          : noPractice ? NO_PRACTICE_WORDS : "There are no organizations with patient-facing providers available."}
        data-testid="patient-organizations-empty"
      />
    </div>
  );
};

export default ProvidersListStatus;
