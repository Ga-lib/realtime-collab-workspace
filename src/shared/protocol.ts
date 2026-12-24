/** First byte of every binary message on a document socket. */
export const DOC_SYNC = 0;
export const DOC_AWARENESS = 1;
/** Server to client: these client IDs disconnected. */
export const DOC_GONE = 2;
/** Server to client: someone joined, send your cursor again. */
export const DOC_WHO = 3;

/** Name of the shared fragment that holds the rich text. */
export const DOC_FIELD = "body";

export const PING = "ping";
export const PONG = "pong";
