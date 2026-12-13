/** A stand-in for `src/net/transport.ts` on the computer's page, for tests/pad/host-feed.mjs only: one phone, no broker, every message kept. */
import type { HostMessage, PadState } from '../../src/net/protocol';
import type { ControllerLink, HostTransport } from '../../src/net/transport';

export class PeerHostTransport implements HostTransport {
  onLink: (link: ControllerLink) => void = () => {};
  onError: (message: string) => void = () => {};
  async open(): Promise<string> {
    const got: HostMessage[] = [];
    let seq = 0;
    const join = () => {
      const link: ControllerLink = {
        id: 'phone', open: true, channelKind: 'unreliable', onMessage: () => {}, onState: () => {}, onClose: () => {},
        sendControl: (m) => {
          got.push(JSON.parse(JSON.stringify(m)) as HostMessage);
          if (m.t === 'ping') link.onMessage({ t: 'pong', id: m.id });
        },
        candidateType: async () => 'host',
        close: () => {},
      };
      this.onLink(link);
      link.onMessage({ t: 'hello', token: 'me' });
      return {
        got,
        say: (m: Parameters<ControllerLink['onMessage']>[0]) => link.onMessage(m),
        state: (s: Partial<PadState>) => link.onState({ seq: seq++ & 255, stickX: 0, stickY: 0, buttons: 0, tilt: 0, rawTilt: 0, clock: 0, ...s }),
      };
    };
    (window as unknown as { __join: unknown }).__join = join;
    return 'ABCD';
  }
  close(): void {}
}
