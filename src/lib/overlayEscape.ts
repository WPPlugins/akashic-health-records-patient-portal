// An expanded combobox closes its own list on Escape (WAI-ARIA); the dialog or sheet around it stays.
export const escapeBelongsToCombobox = (event: KeyboardEvent): boolean =>
  event.target instanceof Element && event.target.getAttribute("aria-expanded") === "true";
