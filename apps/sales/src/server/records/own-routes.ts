/** These records are made by their own routes (an upload, a post, a sent e-mail, a follow), never as plain records. */
export const OWN_ROUTES: ReadonlySet<string> = new Set(['ContentDocument', 'ContentDocumentLink', 'ContentVersion', 'EntitySubscription', 'FeedItem', 'FeedComment', 'EmailMessage']);
