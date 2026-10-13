// THE FLOOR A SUGGESTED SERVICE HAS TO CLEAR TO BE SHOWN AT ALL.
//
// Both booking dialogs pass this to mapSuggestionsToBookableServices as `minConfidence`. It was a bare
// 0.25 written twice, and the api declares the same number a third time as
// SUGGESTION_CONFIDENCE_FLOOR in utils/booking-service-matcher.ts, where the clarifying question's
// trigger counts matches above it.
//
// That is one fact in three places, which is how it drifts. It is named here once for the two client
// call sites, and theSuggestionFloorCannotDrift.test.ts reads the api's own declaration off the
// sibling worktree and pins the two repositories together - so moving one names the other rather than
// quietly making the server ask a clarifying question about a list the client had already cut.
export const SUGGESTION_CONFIDENCE_FLOOR = 0.25;
