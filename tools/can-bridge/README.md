# CAN bridge

An example program that connects a CAN adapter to HmiCraft. It is not part of the app: you run it
yourself, with Python, next to the editor or HmiCraft Player for Windows.

```
CAN adapter  <->  can_bridge.py  <->  WebSocket  <->  HmiCraft (data feed)
```

Frames from the bus go to HmiCraft, where the data source's signal catalog (imported from a DBC
file) turns them into values. With `--send`, frames that HmiCraft sends go onto the bus: those
come from data sources with **Send writes** on, when the project writes a value that belongs to a
CAN signal.

## Setup

1. Install Python 3.9 or later, then the two libraries the bridge uses:

   ```
   pip install python-can websockets
   ```

   HmiCraft does not ship them. python-can supports most adapters: PEAK, Kvaser, Vector, IXXAT,
   slcan and SocketCAN among them. Its documentation lists each adapter's interface and channel
   names and the drivers it needs.

2. Start the bridge with your adapter:

   ```
   python can_bridge.py --interface pcan --channel PCAN_USBBUS1 --bitrate 500000
   ```

   For CAN FD add `--fd --data-bitrate 2000000`.

3. In HmiCraft, select the data source that holds the CAN signals. In the Data panel, give it the
   feed `ws://127.0.0.1:8765` and turn the feed on. Turn on **Send writes** if the project should
   send frames.

## Options

| Option                     | Meaning                                                                 |
| -------------------------- | ----------------------------------------------------------------------- |
| `--interface`, `--channel` | The adapter, as python-can names it (required)                          |
| `--bitrate`                | The bus's bit rate (default 500000)                                     |
| `--fd`, `--data-bitrate`   | CAN FD, and its data phase bit rate                                     |
| `--host`, `--port`         | Where HmiCraft connects (default `127.0.0.1:8765`)                      |
| `--send`                   | Put frames from HmiCraft on the bus. Without it the bridge only listens |
| `--every-ms`               | How often frames go to HmiCraft, together (default 10 ms)               |

**Sending onto a car's bus can make its parts act.** Use `--send` only on a bench or a test bus.

## Without an adapter

The editor has a simulated bus of its own, and it replays recorded logs. You need no bridge for
those. To try the bridge itself without hardware, python-can's `udp_multicast` interface links
programs on one computer: start the bridge on it, and play a recorded log onto it with
python-can's own player (`python -m can.player`, see python-can's documentation).

## The messages

The bridge and HmiCraft exchange JSON over the WebSocket. Both directions use the same message
(08 § 8.5 in the spec):

```json
{ "type": "can", "frames": [{ "id": 291, "data": "0a0002", "extended": false }] }
```

`id` is the arbitration id, `data` the bytes in hex, and `extended` marks a 29-bit id. Any other
program that sends such messages can stand in for this bridge.
