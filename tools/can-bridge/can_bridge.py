"""
CAN bridge for HmiCraft (P1, Docs/spec/05-runtime-semantics.md § 5.9.1, 08 § 8.5).

Connects a CAN adapter to HmiCraft's data feed: frames from the bus go to the editor or the
Windows player as `{"type": "can", "frames": [...]}` messages, where the project's signal catalog
decodes them. With `--send`, frames the project sends (writes of values that belong to a CAN
signal, from data sources with "Send writes") go onto the bus.

    pip install python-can websockets
    python can_bridge.py --interface pcan --channel PCAN_USBBUS1 --bitrate 500000

Then in HmiCraft, give the data source with the CAN signals a feed `ws://127.0.0.1:8765` and
turn it on. python-can supports most adapters (PEAK, Kvaser, Vector, IXXAT, SocketCAN, slcan…);
see its documentation for each one's interface and channel names. HmiCraft does not ship
python-can or websockets: you install them.

By default the bridge only listens. Sending onto a car's bus can make its parts act: use `--send`
only on a bench or a test bus.
"""

import argparse
import asyncio
import json
import sys

try:
    import can
except ImportError:
    sys.exit("python-can is missing: pip install python-can")
try:
    import websockets
except ImportError:
    sys.exit("websockets is missing: pip install websockets")


def frame_json(msg):
    """A bus message as the feed carries it: id, bytes in hex, extended id."""
    return {
        "id": msg.arbitration_id,
        "data": bytes(msg.data).hex(),
        "extended": bool(msg.is_extended_id),
    }


def frame_message(frame, fd):
    """A frame from the feed as a bus message; None for one that is not well formed."""
    try:
        frame_id = int(frame["id"])
        data = bytes.fromhex(str(frame.get("data", "")))
    except (KeyError, TypeError, ValueError):
        return None
    extended = bool(frame.get("extended", False)) or frame_id > 0x7FF
    if frame_id < 0 or frame_id > (0x1FFFFFFF if extended else 0x7FF):
        return None
    if len(data) > (64 if fd else 8):
        return None
    return can.Message(
        arbitration_id=frame_id,
        data=data,
        is_extended_id=extended,
        is_fd=fd and len(data) > 8,
    )


class Bridge:
    def __init__(self, bus, send, fd, every_ms):
        self.bus = bus
        self.send = send
        self.fd = fd
        self.every = every_ms / 1000
        self.clients = set()
        self.pending = []
        self.received = 0
        self.sent = 0

    async def serve(self, ws):
        """One connection from HmiCraft: frames it sends go to the bus (with --send)."""
        self.clients.add(ws)
        print(f"HmiCraft connected ({len(self.clients)} now)")
        try:
            async for text in ws:
                try:
                    message = json.loads(text)
                except ValueError:
                    continue
                if not isinstance(message, dict) or message.get("type") != "can":
                    continue
                for frame in message.get("frames", []):
                    msg = frame_message(frame, self.fd) if isinstance(frame, dict) else None
                    if msg is None:
                        print(f"not a CAN frame, skipped: {frame}")
                    elif not self.send:
                        print(f"HmiCraft sent 0x{msg.arbitration_id:X} {bytes(msg.data).hex()} "
                              "(not put on the bus: start with --send)")
                    else:
                        try:
                            self.bus.send(msg)
                            self.sent += 1
                        except can.CanError as e:
                            print(f"the bus refused 0x{msg.arbitration_id:X}: {e}")
        finally:
            self.clients.discard(ws)
            print(f"HmiCraft disconnected ({len(self.clients)} now)")

    async def read_bus(self, reader):
        while True:
            msg = await reader.get_message()
            if msg.is_error_frame or msg.is_remote_frame:
                continue
            self.received += 1
            self.pending.append(frame_json(msg))

    async def flush(self):
        """Sends what the bus gave, together, a few times a frame of the screen."""
        while True:
            await asyncio.sleep(self.every)
            if not self.pending or not self.clients:
                self.pending.clear()
                continue
            text = json.dumps({"type": "can", "frames": self.pending})
            self.pending = []
            for ws in list(self.clients):
                try:
                    await ws.send(text)
                except websockets.ConnectionClosed:
                    pass

    async def report(self):
        while True:
            await asyncio.sleep(5)
            print(f"bus: {self.received} frames in, {self.sent} out")


async def main():
    p = argparse.ArgumentParser(description="CAN adapter <-> HmiCraft data feed")
    p.add_argument("--interface", required=True, help="python-can interface: pcan, kvaser, vector…")
    p.add_argument("--channel", required=True, help="the adapter's channel, as python-can names it")
    p.add_argument("--bitrate", type=int, default=500000)
    p.add_argument("--fd", action="store_true", help="CAN FD")
    p.add_argument("--data-bitrate", type=int, help="CAN FD data phase bit rate")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--send", action="store_true",
                   help="put frames from HmiCraft on the bus (off: listen only)")
    p.add_argument("--every-ms", type=float, default=10,
                   help="how often frames go to HmiCraft, together (default 10 ms)")
    args = p.parse_args()

    config = {"interface": args.interface, "channel": args.channel, "bitrate": args.bitrate}
    if args.fd:
        config["fd"] = True
        if args.data_bitrate:
            config["data_bitrate"] = args.data_bitrate
    bus = can.Bus(**config)
    bridge = Bridge(bus, args.send, args.fd, args.every_ms)
    reader = can.AsyncBufferedReader()
    notifier = can.Notifier(bus, [reader], loop=asyncio.get_running_loop())
    print(f"{args.interface} {args.channel} at {args.bitrate} bit/s; "
          f"HmiCraft feed: ws://{args.host}:{args.port}"
          f"{'' if args.send else ' (listen only)'}")
    try:
        async with websockets.serve(bridge.serve, args.host, args.port):
            await asyncio.gather(bridge.read_bus(reader), bridge.flush(), bridge.report())
    finally:
        notifier.stop()
        bus.shutdown()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
