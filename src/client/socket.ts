import { CLOSE_DELETED, CLOSE_REMOVED } from "../shared/model";
import { PING, PONG } from "../shared/protocol";

export type LinkStatus = "connecting" | "live" | "offline" | "removed" | "deleted";

const PING_EVERY_MS = 25_000;
const PONG_WITHIN_MS = 8_000;

/** A WebSocket that reconnects with growing pauses and notices silent connections. */
export class Socket {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly path: string,
    private readonly on: {
      open?: () => void;
      message: (data: string | ArrayBuffer) => void;
      status: (status: LinkStatus) => void;
    },
  ) {
    addEventListener("online", this.connectNow);
    addEventListener("offline", this.lost);
    document.addEventListener("visibilitychange", this.wake);
    this.connect();
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    if (this.isOpen) this.ws!.send(data);
  }

  close() {
    this.stopped = true;
    removeEventListener("online", this.connectNow);
    removeEventListener("offline", this.lost);
    document.removeEventListener("visibilitychange", this.wake);
    this.drop();
  }

  private connectNow = () => {
    if (this.stopped || this.ws) return;
    clearTimeout(this.retry);
    this.connect();
  };

  private wake = () => {
    if (document.visibilityState !== "visible") return;
    if (this.isOpen) this.ping();
    else this.connectNow();
  };

  private connect() {
    const url = new URL(`/api${this.path}`, location.href);
    url.protocol = url.protocol.replace("http", "ws");
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.pinger = setInterval(this.ping, PING_EVERY_MS);
      this.on.open?.();
    };
    ws.onmessage = (event) => {
      clearTimeout(this.deadline);
      this.deadline = undefined;
      if (event.data !== PONG) this.on.message(event.data);
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      if (event.code === CLOSE_REMOVED || event.code === CLOSE_DELETED) {
        this.close();
        this.on.status(event.code === CLOSE_REMOVED ? "removed" : "deleted");
      } else this.lost();
    };
  }

  private ping = () => {
    if (!this.isOpen) return;
    this.ws!.send(PING);
    this.deadline ??= setTimeout(this.lost, PONG_WITHIN_MS);
  };

  private drop() {
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    clearTimeout(this.deadline);
    this.deadline = undefined;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private lost = () => {
    if (this.stopped) return;
    this.drop();
    this.on.status("offline");
    const wait = Math.min(15_000, 500 * 2 ** this.attempt++) * (0.7 + Math.random() * 0.6);
    this.retry = setTimeout(() => this.connect(), wait);
  };
}
