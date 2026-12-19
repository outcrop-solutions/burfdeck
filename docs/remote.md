# The phone remote

How does a phone talk to burfdeck while presenting?

Over Bluetooth Low Energy, with no network. The burfdeck app on the laptop offers one Bluetooth
service; the burfdeck remote app on an Android phone (`apps/android/`) finds it, connects, and
from then on the two pass small messages. From the phone go the presenter's presses (next slide,
blank the screen, run the demo's step) and, while the pointer is on, where it points and how it looks. To the
phone go the slide on show, its cues and notes, the demo's steps and the timing, the moment any
of them change, and a picture of every slide, sent ahead of time so the phone never waits for
one.

This guide is the contract between the two. The burfdeck side and the phone app are built to it
at the same time, by different people, so it says exactly which bytes each message is. A change
to either side that changes a message changes this guide in the same pull request.

Why Bluetooth rather than a web page over Wi-Fi or the assistant tools, and why one service per
laptop, is in [project-summary.md](project-summary.md), section 11, "The phone remote". The short
version: a phone's browser gives a page the motion sensor only over HTTPS, campus Wi-Fi often
stops two devices from reaching each other, and the assistant tools can only answer a question,
never tell the phone that the slide changed.

## The service and what it carries

The laptop is the Bluetooth *peripheral*: it offers the service and advertises it. The phone is
the *central*: it looks for the service and connects. burfdeck offers the service through BlueZ,
Linux's Bluetooth service, over D-Bus (`org.bluez.GattManager1` for the service,
`org.bluez.LEAdvertisingManager1` for the advertisement), from the Electron app's main process.

The service has four characteristics, the separate channels a Bluetooth service is made of. Two
carry JSON messages, one each way; two carry the binary streams, one each way.

| Name | UUID | Which way | BlueZ flags | Carries |
|---|---|---|---|---|
| The service | `ee990001-43f7-4db2-b477-f5dcfef8a507` | | | |
| Command | `ee990002-43f7-4db2-b477-f5dcfef8a507` | phone to laptop | `write`, `encrypt-authenticated-write` | the phone's JSON messages, each frame written with a response |
| State | `ee990003-43f7-4db2-b477-f5dcfef8a507` | laptop to phone | `notify`, `encrypt-authenticated-notify` | the laptop's JSON messages, as notifications |
| Pointer | `ee990004-43f7-4db2-b477-f5dcfef8a507` | phone to laptop | `write-without-response`, `encrypt-authenticated-write` | 8-byte pointer and drawing packets, written without waiting for a response |
| Pictures | `ee990005-43f7-4db2-b477-f5dcfef8a507` | laptop to phone | `notify`, `encrypt-authenticated-notify` | slide pictures in chunks, as notifications |

The UUIDs were made at random for burfdeck and share everything but their first group, so they
read as a family. They never change: a phone app built today must find tomorrow's burfdeck.

**Why four characteristics rather than one.** A command has to arrive, in order, and the phone
must know it did, so Command is written with a response. A pointer position is out of date 16 ms
later, so Pointer is written without one: waiting for an answer to each of 60 positions a second
would hold every position up behind the last. Pictures are kept off State so that the JSON
messages are never mixed with picture bytes, and each side tells the two apart by where they
arrived, not by looking inside.

**Why JSON for most, and binary for two.** Commands and state are a few a second at most, and
JSON is easy to read in a log and to extend: a new field is ignored by an older phone. The two
streams are different. A pointer packet comes 60 times a second and must always fit in one
Bluetooth packet; at 8 fixed bytes it does, at any link size, and there is nothing to parse.
Pictures are JPEG bytes already; written into JSON they would have to be encoded as text, which
makes them a third bigger and a third slower to send.

**The encryption flags.** `encrypt-authenticated-*` makes BlueZ itself refuse to read, write or
subscribe for any phone that is not paired with the laptop over an encrypted link whose pairing
was confirmed by the person (a six-digit number compared on both screens). So a stranger's phone
nearby cannot even ask. "Allowing a phone" below adds burfdeck's own question on top.

## Finding the laptop and connecting

**The advertisement.** While burfdeck offers the service (whenever it has a deck open, see
"When the service is offered"), it advertises it: an `org.bluez.LEAdvertisement1` of type
`peripheral`, with `ServiceUUIDs` set to the service's UUID and `Includes` set to
`["local-name"]`, so the laptop's Bluetooth name (usually the computer's name) goes with it. A
phone near two laptops running burfdeck lists both by name.

**On the phone**, in this order. Android drops a second Bluetooth request started before the
first has answered, so the app sends each request only after the last has answered.

1. Scan with a filter on the service's UUID, and connect.
2. Ask for an MTU of 517 (`requestMtu(517)`). The MTU is the largest Bluetooth packet the link
   carries; every size below is worked out from the one granted.
3. Ask for the 2M radio mode (`setPreferredPhy` with `PHY_LE_2M_MASK`) and the fastest
   connection interval (`requestConnectionPriority(CONNECTION_PRIORITY_HIGH)`): how often the two
   radios meet to exchange packets, 15 ms when granted.
4. Find the service, and subscribe to State and Pictures (write their notification descriptors).
   Android may answer "find the service" from the list it remembers from an earlier connection
   to the same laptop, made while burfdeck was not running, and so say the service is missing
   when it is there. So when it is missing, the phone has Android forget that list once
   (`BluetoothGatt.refresh`, reached by name since it is not in Android's published interface),
   waits half a second, and asks again; only then does it say the laptop has no burfdeck.
   The first time, this is refused because the phone is not paired, and Android starts pairing
   by itself; both screens show a six-digit number, and the presenter confirms it on both. Once
   paired, subscribe again.
5. Write `hello` to Command (see "From the phone").

burfdeck learns the MTU from the `mtu` option BlueZ passes with every write, so the phone's
`hello` must come after step 2 has answered. With several phones connected, burfdeck sizes what
it sends to the smallest MTU among them. What it sends is a little smaller than a write of the
same MTU, because of how BlueZ sends notifications ("Why a notification carries less than a
write", below).

On the Pixel 10 Pro used to try this, every request was granted: MTU 517, the 2M mode and a
15 ms interval. With a smaller MTU everything still works, only more slowly, because every size
in this guide is worked out from the MTU and none is fixed.

## Allowing a phone

Two things stand between a phone and the lecture.

**Pairing**, which is Bluetooth's own. The characteristics' flags make BlueZ refuse a phone that
is not paired, so pairing has to happen first, and it needs the presenter at both screens to
confirm the same six-digit number. On the laptop the number is shown by the desktop's own
Bluetooth agent (the part of KDE or GNOME that handles pairing), not by burfdeck. This is checked
by hand in issue 230; the research check connected without pairing.

**burfdeck's question.** Being paired with the laptop, for headphones or anything else, is not
the same as being trusted to drive a lecture. So the first time a paired phone says `hello`,
burfdeck's window asks the presenter "Allow a phone to drive your presentations?", naming the
phone by the name BlueZ has for it, with two answers: Allow, and Not now (Esc). It shows no
pairing number; the desktop's own prompt did that. The window beside the editor always asks.
While presenting, that window is usually behind the presenting windows, so the presenter view
asks too, and never the room's window; with the slides presented alone, with no presenter view,
only the window beside the editor asks, behind the slides. The first answer given closes the
question everywhere, and the question closes by itself if the phone disconnects before anyone
answers (`view/phone-remote.ts`). The window's status bar, and the presenter view's top bar, say
whether a phone is connected, or why none can be. Allowing it is remembered in burfdeck's settings folder, in `remote-phones.json`
beside `recent.json`, by the Bluetooth address BlueZ gives the paired phone (its identity
address, which stays the same when the phone changes the address it broadcasts):

```json
[{ "address": "4C:2E:5E:11:A0:3B", "name": "Pixel 10 Pro", "allowed": "2026-12-18" }]
```

**Which address.** A phone pairing for the first time does not connect under its identity
address. Android, like most phones, connects under a private address that it changes every few
minutes, and hands the laptop its identity address, with the key that recognises its later private
addresses, only as pairing ends. BlueZ 5.88 then changes the same device's `Address` and
`AddressType` to the identity address, keeping its D-Bus path, and only after that says the phone
is `Paired` (`device_update_addr` in BlueZ's `src/device.c`, called from `new_irk_callback` in
`src/adapter.c`). The phone may already write `hello` before then, since the link is encrypted a
moment before pairing ends. So burfdeck follows the device's address as it changes, and holds a
phone's `hello` while its address is still a private one (a random address whose two highest bits
are 01) and it is not yet paired; the presenter is asked, and the file written, under the identity
address. The wait is usually under a second. If the address has not settled after 10 seconds (a
phone paired without giving its identity), burfdeck goes ahead with the address it has, and moves
the line to the identity address if one comes later. On every later connection, Linux recognises
the phone's private address from the key and BlueZ gives the identity address from the start.

A real Pixel 10 Pro showed why: before this, burfdeck wrote down the private address the phone
first connected under, and asked about it again on the next connection. A line written then holds
an address no phone will use again; it lets nothing in, and can be removed by hand.

Once allowed, the phone connects and is welcomed with no question. Refusing it is remembered only
until burfdeck closes, so a phone reconnecting by itself does not ask again and again, and a
mistaken refusal is undone by restarting.

**What a phone not allowed gets.** Nothing but its own `access` messages. Its writes to Command
other than `hello` are answered with BlueZ's `org.bluez.Error.NotAuthorized` (the phone sees ATT
error 0x08, insufficient authorisation), and its pointer packets are dropped. BlueZ sends each
notification to every phone subscribed, not to one, so while a phone waits for the presenter's
answer burfdeck holds back every other message, to every phone, until the presenter has
answered; and a refused phone is disconnected (`org.bluez.Device1.Disconnect`) as soon as it
connects. The question comes once per phone, usually before the lecture, so holding back for the
few seconds it takes costs nothing in practice.

BlueZ does have a route that sends to one phone: `AcquireNotify`, with which BlueZ 5.88 keeps a
separate socket for each phone subscribed (its `src/gatt-database.c`). burfdeck does not use it.
The program has to hand BlueZ that socket over D-Bus, and passing an open socket needs a compiled
add-on for Node (dbus-next's usocket), which the AppImage would have to carry and build for older
Linux machines, as it does the editor's terminal. Holding back is simpler, and enough.

**Taking it back.** Removing the pairing in the desktop's Bluetooth settings stops the phone at
once, because the link then fails the encryption flags. Removing its line from
`remote-phones.json` makes burfdeck ask again next time.

## How a JSON message is written

Each JSON message is one object, as UTF-8 text, with a `type` field saying what it is. Most fit
in one Bluetooth packet; notes can run to several kilobytes, so every message is sent as one or
more **frames**, each one write (on Command) or one notification (on State).

A frame is one header byte, then a piece of the message's text. How long the piece may be
depends on which way the frame goes:

- **A write from the phone** carries up to MTU − 3 bytes (3 bytes of each packet are Bluetooth's
  own), so a frame carries up to MTU − 4 bytes of text. At MTU 517, 513 bytes.
- **A notification from burfdeck** carries up to MTU − 5 bytes, and never more than 512, so a
  frame carries up to that less 1 bytes of text. At MTU 517 or 518, 511 bytes. "Why a
  notification carries less than a write" says why.

| Bits of the header byte | Meaning |
|---|---|
| `0x80` | Set when more frames of this message follow; clear on its last frame (and on a message of one frame) |
| `0x7F` | The message's number, 0 to 127: the same in every frame of one message, one more than the last message's, back to 0 after 127. Each side counts the messages it sends, from 0 on each new connection |

The receiver adds each frame's bytes to the message being built, and reads the message when a
frame without `0x80` arrives. It joins the bytes before turning them into text, since a frame may
end in the middle of a letter written in two or more bytes. A frame whose number differs from
the message being built means the rest of that message was lost: the receiver throws the part
away and starts again from this frame. Over a working connection that never happens; the number
is a check, not a repair.

A one-frame message, number 5, `{"type":"press","action":"blank"}`:

```
05 7B 22 74 79 70 65 22 3A 22 70 72 65 73 73 22 ...      header 0x05: number 5, no more frames
```

A 1,200-byte `slide` message from burfdeck, number 6, at MTU 517: three frames, with headers
`0x86` (511 bytes of text), `0x86` (511 bytes) and `0x06` (the last 178).

### Why a notification carries less than a write

The MTU BlueZ passes with a phone's write is not what one notification to that phone can carry.
Sized to the MTU less 3, as at first, every slide picture reached a paired Pixel 10 Pro damaged:
each chunk arrived 2 bytes short, and the phone showed placeholders. The cause is in BlueZ 5.88's
own code:

- Once the phone says it can take several notifications in one packet (it writes the Client
  Supported Features characteristic; Android does on an encrypted link), BlueZ sends every
  notification as a "multiple handle value notification", which carries the value's length as
  well: 5 bytes of each packet are Bluetooth's own, not 3. `src/gatt-database.c` asks for this
  when it sends a notification, and `bt_gatt_server_send_notification` in
  `src/shared/gatt-server.c` cuts a value too long for the packet to fit, telling no one.
- The `mtu` option is the largest MTU of the link's channels (`bt_att_get_mtu`, which
  `bt_att_attach_chan` in `src/shared/att.c` raises for each channel added), and BlueZ cuts by
  that same number. On the Pixel it was 518, though the phone had asked for 517 and been granted
  it.

So burfdeck puts at most MTU − 5 bytes in a notification, which BlueZ always sends whole, and
never more than 512, the longest value Bluetooth allows a characteristic. At MTU 517 or 518 that
limit also keeps each packet within 517 bytes, so it still fits if a larger channel closes; BlueZ
holds back a packet too long for every channel left, and everything queued behind it. The rule is
`notificationRoom` in `apps/desktop/src/remote/framing.ts`. It costs 2 bytes of each 510-byte
chunk, under half a percent more chunks. The research check before (see "What was measured") lost nothing at 510 bytes a chunk
because its phone was not paired, which is likely why the phone did not ask for several
notifications in a packet; that was not checked.

A receiver ignores a message whose `type` it does not know, and fields it does not know, so
either side can add to the contract without breaking an older other side (see "Changing this
contract").

## From the phone

Every one of these is written to Command. burfdeck does not answer a command with a message of
its own: what changed comes as the usual state messages below. When a command does nothing, the
laptop says why with a `note`.

### `hello`

The first message after subscribing, on every connection and reconnection.

```json
{ "type": "hello", "protocol": 1, "app": "0.3.0", "phone": "9f3c1a7e5b2d4c80", "pictures": { "set": "m4k2q9", "have": [[1, 12], [15, 15]] } }
```

- `protocol`: the version of this contract the app speaks, 1 here.
- `app`: the app's version, for logs.
- `phone`: 16 hex digits the app makes at random the first time it runs and keeps. It is only an
  address for `access` and `welcome` messages, which every subscribed phone receives, so each
  phone knows which are its own. Allowing a phone goes by its Bluetooth address, never by this.
- `pictures`: left out when the phone has none. Otherwise the picture set it has (from the last
  `pictures` message) and which slides of it, as ranges from and to, both included. burfdeck
  sends only the others.

### `go`

Move between slides.

```json
{ "type": "go", "move": "next" }
{ "type": "go", "move": "previous" }
{ "type": "go", "slide": 15 }
```

While presenting, `next` and `previous` do exactly what → and ← do in the presenting windows: on
a page with `build: true`, a bullet at a time first, and between screens the theme's transition.
A clicker that skipped the bullets would be no use for a page that builds. When not presenting,
they step one screen in the author's window, as the assistant tools' `show_slide` does.

`slide` is the slide's number as its footer shows it, counting every screen of the deck from 1,
which is what the presenter reads on the phone. While presenting it moves the presentation;
otherwise the author's window.

### `start-presenting` and `stop-presenting`

```json
{ "type": "start-presenting" }
{ "type": "start-presenting", "slide": 4 }
{ "type": "stop-presenting" }
```

Starting presents as P does in the author's window: the slides on the room's screen and the
presenter view on the laptop's. From the slide on show, unless `slide` names one.
`stop-presenting` does what Esc does.

### `press`

One of the presenting windows' keys, exactly as the assistant tools' `presenting_action` presses
it (`docs/assistant.md`, "Driving a presentation from another program").

```json
{ "type": "press", "action": "demo-run-step" }
```

| `action` | Key | Does |
|---|---|---|
| `blank` | B | blanks the room's screen to black, or brings it back |
| `timing` | T | shows or hides the timing plan in the presenter view |
| `demo` | D | shows the page's next live demo in place of the slide |
| `video` | V | plays the slide's next video in place of it |
| `pause` | K | pauses the video playing, or plays it on |
| `close` | Ctrl ] | back from a demo or video to the slide, or from the demo browser to the terminal |
| `demo-next-step` | Page Down | puts the demo's next step on its input line, or moves the demo browser on |
| `demo-previous-step` | Page Up | puts the previous step on the input line |
| `demo-run-step` | Enter | runs the step on the input line, or opens its web page; does not move on |

The list is `PRESENTING_ACTIONS` in `apps/desktop/src/protocol.ts`. A new key added there is
added here too, in the same pull request; an older phone simply has no button for it.

### `pointer-style`

How the pointer looks: sent whenever the presenter changes it on the phone, and as soon as the
phone is welcomed after `hello`, when it has a look saved from an earlier lecture (not before
`welcome`, since burfdeck refuses everything but `hello` from a phone not yet allowed). burfdeck
applies it at once to every presenting surface that draws the pointer, and sends it on to every
phone (see `pointer-style` under "To the phone").

```json
{ "type": "pointer-style", "size": 0.4, "trail": 300, "colour": "cobalt" }
```

- `size`: from 0 to 1, where the dot's size falls between the theme's smallest and largest
  pointer sizes. A fraction rather than pixels, so the same choice suits every screen and theme.
- `trail`: how long the dot's trail lasts, in milliseconds, from 0 (no trail) to 2000.
- `colour`: one of `red`, `cobalt`, `amber`, `green` or `white`. The theme says what each one is.
  The phone draws each swatch with a white ring and a thin dark edge, and burfdeck draws the dot
  the same way, so it shows on light, dark and cobalt slides alike.

A value out of range is brought into range; an unknown colour leaves the colour as it was.

### `clear-drawing`

```json
{ "type": "clear-drawing" }
```

Removes every line drawn from the phone, in both presenting windows and in the demo browser's page
(see "Drawing"). The phone sends it from the Clear button in its pointer panel.

### `ack`

How many picture chunks the phone has received on this connection, counting every picture,
and counting the chunks it threw away (one before any `pictures` message, or of a picture whose
start it missed). Sent after every 16th chunk, and after the last chunk of each picture (see
"Slide pictures").

```json
{ "type": "ack", "chunks": 160 }
```

### `picture-again`

Asks for one slide's picture again, when its chunks did not join up (a chunk missing, or the
JPEG not reading). A picture that arrives whole but does not read is asked for once; if it does
not read the second time either, the phone gives that slide up until the next set.

```json
{ "type": "picture-again", "slide": 7 }
```

## To the phone

Every one of these is a notification on State, to every phone subscribed (see "Allowing a
phone" for why that is safe). Each message replaces everything the phone knew about its part:
a `slide` message is the whole slide, never a change to the last one. So a phone that missed one
is right again at the next, and after reconnecting it is sent all of them afresh.

### `access`

To a phone that has said `hello` and is not welcomed, saying why.

```json
{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "asking" }
```

| `state` | Means | The phone shows |
|---|---|---|
| `asking` | burfdeck's window is asking the presenter whether to allow this phone | "Allow this phone on the laptop" |
| `refused` | the presenter said no; burfdeck disconnects the phone next | "The laptop refused this phone" |
| `update-phone` | the phone's `protocol` is older than burfdeck can talk to | "Update the burfdeck app" |
| `update-burfdeck` | the phone's `protocol` is newer than burfdeck's | "Update burfdeck on the laptop" |

The two updates also carry `"protocol"`, the version burfdeck speaks. A phone ignores an
`access` message with another phone's `phone`.

### `welcome`

The phone is allowed. Sent once after `hello` (at once for a phone allowed before, or when the
presenter allows it), and followed straight away by `pointer-style`, `deck`, `slide`, `presenting`, `demo`,
`timing` and, while presenting, `pictures`.

```json
{ "type": "welcome", "phone": "9f3c1a7e5b2d4c80", "protocol": 1, "burfdeck": "0.3.0", "computer": "jp-laptop" }
```

`computer` is the laptop's Bluetooth name, as the advertisement gave it.

### `deck`

The deck the phone is driving: the one in the window the presenter used last, exactly as the
assistant tools choose it (`packages/mcp/src/which-deck.ts`). Sent after `welcome`, and again
whenever the presenter turns to another deck's window, followed by every other message for that
deck.

```json
{ "type": "deck", "title": "Cell biology 1" }
```

### `slide`

The slide on show: while presenting, the one the presenting windows show; otherwise the one in
the author's window. Sent whenever any field changes, including the cues or notes while the
author edits the page.

```json
{
  "type": "slide",
  "slide": 4,
  "slides": 31,
  "page": "osmosis",
  "number": 3,
  "title": "Osmosis",
  "screen": 1,
  "screens": 2,
  "cues": "- Ask who has seen a raisin swell",
  "notes": "Water moves towards the side with more dissolved in it.\n\n**Pause** for the question.",
  "demos": [{ "name": "osmosis-sim", "title": "Osmosis simulator", "ready": true }],
  "videos": 1
}
```

- `slide`, `slides`: the footer's number, from 1, of how many in the deck.
- `page`, `number`, `title`: the page's name (its file name without `.md`), its place in the deck
  from 1, and its title.
- `screen`, `screens`: which of the page's screens this is, from 1, of how many.
- `cues`, `notes`: the page's `::: cues` and `::: notes` boxes as the author wrote them, in
  markdown, as `current_slide` with `notes` gives them; `""` when the page has none. They belong
  to the page, so every screen of a page that spilled gives the same ones. The phone draws them
  in its own way, for its own screen.
- `demos`: the live demos the page's `::: demo` box names, in order, and whether each is set up;
  `[]` when none. A phone lights its Demo button when there are some.
- `videos`: while presenting, how many videos V plays on the screen on show; `0` when it has
  none, and while the deck is not being presented, when V does nothing. It counts the screen, not
  the page: a page that spills can have its video on its second screen, and V plays only the
  videos of the screen on show. A video on the web in a deck without `stream-videos = true` is
  drawn as a placeholder and does not play, so it does not count. The presenting windows count
  them as they draw the screen, from the same list V plays from, so the number and V always agree;
  just after a move it can be `0` for a moment, until the windows have drawn the new screen and a
  second `slide` brings the count. The phone lights its Video key when there is at least one and
  dims it otherwise, as it does Demo. A burfdeck older than this field leaves it out, and the
  phone then keeps Video lit, as before.

### `presenting`

Whether the deck is being presented, and what the room sees. Sent whenever any field changes.

```json
{ "type": "presenting", "presenting": true, "presenterView": true, "blank": false, "build": 2, "video": null, "demo": "osmosis-sim" }
```

- `presenting`: false when the deck is not being presented; the other fields are then false or
  null.
- `presenterView`: the presenter view is open (not when presenting the slides alone). The timing
  plan exists only in it.
- `blank`: the room's screen is blanked (B).
- `build`: on a page with `build: true`, how many of the screen's bullets are showing; null when
  all are, or the page does not build.
- `video`: null while the slide is on show; `{ "paused": false }` while a video plays in its
  place, `true` when paused (K).
- `demo`: the name of the live demo shown in place of the slide (D), or null.

### `demo`

The live demo on show in place of the slide, and its steps, as the presenter view lists them for
the slide on show (`stepsForPage`, which both share). Sent whenever a step is put on the input
line or run, the demo browser opens or closes, or another demo comes on show; `null` when none
is on show.

```json
{
  "type": "demo",
  "demo": {
    "name": "mcp-board",
    "title": "An MCP board",
    "browsing": false,
    "line": 4,
    "total": 9,
    "before": 2,
    "after": 3,
    "steps": [
      { "number": 3, "kind": "run", "text": "gh repo create demo-board --private", "note": "Say why private", "ran": true },
      { "number": 4, "kind": "open", "text": "https://github.com/your-name/demo-board", "ran": false },
      { "number": 5, "kind": "mark", "text": "create_issue", "callout": "The tool's name", "ran": true, "found": false },
      { "number": 6, "kind": "show-browser", "ran": false }
    ]
  }
}
```

```json
{ "type": "demo", "demo": null }
```

- `browsing`: the demo browser is on show in place of the terminal.
- `line`: the number of the step on the input line, or null before one is put there.
- `total`: how many steps the whole demo has. `before` and `after`: how many belong to slides
  before and after this one.
- `steps`: the slide's steps. `number` counts from 1 in the whole demo, as the presenter view
  numbers them. `kind` is `run` (`text` is the command), `open` (`text` is the web address),
  `show-browser` (no `text`), `mark` (`text` is the text to highlight) or `mark-page` (`text` is
  the CSS selector); the last two come with the mark steps (issue 238). `kind` and `text` are
  worked out by `stepKind` in `packages/format/src/demo.ts`, as the assistant tools'
  `current_slide` gives them too. `callout`, on a mark step only, is the words the room reads
  beside the mark, left out when it has none. `note` is the step's note, left out when it has
  none. `ran` is true once the step has run.
- `found`: only on a `mark` or `mark-page` step that has run. false when the text was not there,
  so the room saw nothing; the phone then says "not found" beside the step, as the presenter view
  does.

### `timing`

Where the lecture is in its timing plan (`[timing]` in `deck.toml`). null when the deck has no
plan, when not presenting, or when there is no presenter view, which is the only place the plan
is kept. Sent when presenting starts, when a section is reached, and after `welcome`; not every
second.

```json
{ "type": "timing", "timing": { "sections": 4, "section": "Part 2: Tools", "index": 2, "left": 312, "late": 180 } }
```

```json
{ "type": "timing", "timing": { "sections": 4, "section": null } }
```

- `sections`: how many sections the plan has.
- `section`, `index`: the section the lecture is in (the furthest reached, so going back to an
  earlier slide does not move it), and its place from 1. `section` is null, and the rest left out,
  before the first section's page has been shown.
- `left`: the section's seconds left when the message was sent; below 0 once it has run over.
- `late`: how many seconds late the section was reached against the plan; below 0 when early.

The phone keeps the clock itself, so the laptop need not send a message a second: seconds left
now is `left` less the seconds since the message arrived, and how far behind the lecture is now
is `late` plus however far the section has run over (`max(0, −left now)`). These are the
presenter view's own sums (`apps/desktop/src/view/timing.ts`), and like it the phone warns once
the lecture is more than a minute behind. The phone's and laptop's clocks never need to agree,
since only lengths of time are sent.

### `pictures`

A set of slide pictures is coming on Pictures. Sent when presenting starts, and to a phone that
says `hello` while presenting, before any of the set's chunks.

```json
{ "type": "pictures", "set": "m4k2q9", "slides": 31, "width": 720, "height": 405, "format": "jpeg" }
```

- `set`: names this set of pictures; a new one is made each time presenting starts. A phone
  keeps one set at a time, and throws the old away when another `set` arrives.
- `slides`: how many slides, so how many pictures, numbered as the footers number the slides.
- `width`, `height`: each picture's size in pixels.

### `pointer-style`

How the pointer looks now, in the same shape as the phone's `pointer-style`. Sent after
`welcome`, and whenever any phone changes it, so two phones always show the same choice. Until a
phone has set one since burfdeck opened, it is the starting look of the deck's theme (its
`[marks]`, docs/file-formats.md, section 5), and it is sent again whenever that changes: when the
theme is edited, or the phones turn to a deck in another theme. Once a phone has set one, it is the
last one set, whatever the deck.

```json
{ "type": "pointer-style", "size": 0.4, "trail": 300, "colour": "cobalt" }
```

### `note`

Why a command did nothing, in words for the presenter, as the presenting windows and the
assistant tools say it. The phone shows it for a few seconds.

```json
{ "type": "note", "text": "There is no demo on this slide." }
```

## After connecting, and after a drop

A connection goes:

```
phone                                   laptop
  connect, MTU, 2M, interval
  subscribe to State and Pictures
  hello                          ──▶
                                 ◀──    access "asking"        (first time only; the window asks)
                                 ◀──    welcome
                                 ◀──    pointer-style, deck, slide, presenting, demo, timing
  pointer-style (if saved)       ──▶
                                 ◀──    pictures                (while presenting)
                                 ◀──    picture chunks …
  ack every 16 chunks            ──▶
  go, press, pointer …           ──▶
                                 ◀──    slide, presenting, demo … as they change
```

**A dropped connection changes nothing on the room's screen.** The laptop forgets the phone's
connection and carries on; the keyboard still drives the lecture. The phone reconnects by itself,
straight to the same laptop, says `hello` again with the pictures it has, and is sent everything
afresh. Message numbers start again from 0 on the new connection. Meanwhile the phone keeps the
last slide on show, with its keys dimmed under a banner, "Lost the laptop for a moment".

**How the phone tries again.** It waits 1, 2, 4, 8, 16 and then 30 seconds between tries, until
it connects or the presenter disconnects. A try counts as failed, and the next one is booked, when
Android will not start it (`connectGatt` gives back nothing, as it does while Bluetooth is off) or
when the laptop has not answered within 10 seconds. Before both were counted, a try made while the
phone's Bluetooth was off waited for an answer that never came, and the phone never reconnected
(issue 269).

**When the phone's own Bluetooth is turned off.** While it is connected or reconnecting, the phone
listens for its Bluetooth being turned off and on (Android's `ACTION_STATE_CHANGED`). Turned off,
it stops trying, since no try can work, and the banner over the last slide says "Bluetooth is off
on this phone. Turn it on to reconnect." Turned on again, it connects to the same laptop at once,
with the wait between tries started afresh, rather than up to 30 seconds later. The laptop needs
nothing for this: it already lets a phone it has allowed come back, and catches it up. A phone
that was disconnected while Bluetooth was off stays disconnected when it comes back on. Opening
the app with Bluetooth off says so, and the phone starts looking for the laptop as soon as it is
turned on.

**When the service is offered.** Whenever burfdeck has a deck open, so the phone can start
presenting, not only while presenting. When the last deck closes, burfdeck takes the service and
its advertisement away, the phone's connection closes, and the phone goes back to looking.

## The pointer and drawing

The pointer is a toggle on the phone: tap Pointer to turn it on, tap again to turn it off. While
it is on, the phone writes 8-byte packets to Pointer, about 60 a second, without a response. burfdeck passes each on to the presenting windows without waiting for anything, and the
newest wins.

| Bytes | Field | Meaning |
|---|---|---|
| 0–1 | sequence | 0 to 65535, one more for each packet, back to 0 after 65535 |
| 2 | kind | 0 off, 1 point, 2 draw, 3 lift |
| 3 | stroke | for draw and lift, which line (0 to 255, back to 0); 0 for off and point |
| 4–5 | across | 0 is the left edge, 65535 the right |
| 6–7 | down | 0 is the top edge, 65535 the bottom |

Numbers are little-endian, lowest byte first, as Bluetooth's own numbers are (on Android,
`ByteBuffer.order(ByteOrder.LITTLE_ENDIAN)`). Across and down are fractions of what the room's
window shows in place of the slide, a slide, a terminal, the demo browser or a video: a fraction
`f` is sent as `round(f × 65535)`, and read back as the number divided by 65535. Fractions rather
than pixels, so the dot lands in the same place however the slide is fitted to each screen.

- **off**: the pointer is hidden; across and down are 0. Sent once when the pointer is turned off.
  It also ends a line being drawn.
- **point**: the dot is at across, down. It also ends a line being drawn.
- **draw**: the dot is at across, down, and so is the pen, on line `stroke`. A draw packet for a
  line other than the one being drawn starts a new line there; one for the line being drawn carries
  it on to there.
- **lift**: line `stroke` ends at across, down, and the dot stays there: the pointer is still on.
  A lift for a line that is not being drawn draws nothing.

The phone counts its lines from 0, one more for each, back to 0 after 255. See "Drawing" for when
it sends which.

The pointer at 25% across and halfway down, packet number 513:

```
01 02   01   00   00 40   00 80
seq 513 point --  16384   32768
```

**Late and missing packets.** Packets written without a response still arrive in order on one
connection, but a laptop that is slow for a moment may be handed two at once. burfdeck ignores a
packet that is not newer than the last it acted on: newer means `(sequence − last) mod 65536`
is between 1 and 32767. The first packet after connecting is always taken. While the pointer is
on the phone keeps sending even when it is still, at least every 100 ms (while drawing, as draw
packets), and burfdeck hides the dot when nothing has come for 500 ms, so a phone that drops out
never leaves a dot stuck on the room's screen. The service on the laptop hides it, and each
presenting window does too, on its own clock, so the rule holds whatever sends the positions.

**How the phone aims.** From Android's game rotation vector: the phone's orientation from its
gyroscope and accelerometer, without the compass, so a steel lectern or a laptop's magnets do not
make the dot jump. The orientation when the pointer is turned on is the middle of the slide.
Two motions move the dot across, one for one: swinging the top of the phone left or right moves
it the same way, and twisting the phone about its own long axis moves it too, raising the right
edge moving it left and raising the left edge moving it right. Tipping the top up or down moves
it up or down. About 20 degrees either way reaches the edge, where the dot stays.

The twist's direction was chosen on a phone: held like a remote, screen up and top tipped up, the
hand swings and twists together, and this way round the two draw as the presenter expects. The
first version read across as the turn about the upright alone, so a twist leaked in at under half
strength (0.44 of it with the top tipped up 26 degrees) and in the other direction. A pure swing
or a pure twist is read exactly at any tilt, but a motion that is a bit of both, such as a roll of
the forearm, moves the dot more the more steeply the phone points: 1.6 times its angle at 26
degrees, 3.7 at 60, and without limit with the top straight up, where a twist and a turn are the
same motion (`apps/android/…/pointer/Aim.kt`). The phone asks for 60 readings a second and sends at
most one position every 16 ms, the newest.

**Re-centring.** While the pointer is on, the phone shows a Re-centre button. It is the phone's
alone: it takes the phone's orientation at that moment as the middle of the slide, and nothing is
sent but the new positions that follow.

**How the dot looks** is set from the phone while the pointer is on, with `pointer-style` (see
"From the phone"): its size, how long a trail it leaves, and one of five colours. The theme gives
the look it starts with, and what each of the five colours is. The phone remembers the presenter's
last choice between lectures; burfdeck keeps it only while it is open, and never writes it into a
page, a theme or any other file.

**Drawing.** Pressing and holding Pointer while the pointer is on draws. After a quarter of a second
held, the key turns solid red and reads "Drawing", and the phone starts a new line: it sends draw
packets with the line's number in place of point packets, the first at once where the dot is.
Letting go sends one lift where the pen is, and the phone goes back to point packets; the pointer
stays on. A press shorter than a quarter of a second is a tap, and turns the pointer off, as
before. Holding Pointer while the pointer is off never draws: however long the press, the pointer
comes on when it is let go, as a tap would turn it on. A line can then only start once the
presenter can see where the dot is, rather than at the middle of the slide wherever the phone
happens to point.

Holding the phone's volume-up key while the pointer is on draws the same way, for a hand that
finds it hard to hold the on-screen key down while aiming: a finger on the side key leaves the
thumb free and the grip steady. The line starts as soon as the key goes down, since a side key has
no tap to be told apart from a hold, and ends when it comes up; the on-screen Pointer key turns red
and reads "Drawing", and the phone buzzes, as for a held Pointer. While the pointer is on, the key's press,
its repeats while held and its release are all used up by drawing, so the volume does not change.
Volume down is never taken, and with the pointer off neither key is: both change the volume as
usual, and volume up never turns the pointer on. Holding Pointer and volume up together makes one
line, which starts with the first and ends when the last is let go, and a quick touch of Pointer
while the key is drawing joins the line rather than turning the pointer off. If the pointer goes off
while the key is held (the app leaving the screen, or presenting ending), the line ends there, and
letting the key go then changes nothing. Android gives an app its keys only while it is on the
screen, so nothing is caught with the screen off or another app in front. The hint under the deck's
title says so: "Hold Pointer or volume up to draw · let go to stop · tap to turn off".

A line is drawn in the pointer's colour when it started, a quarter of the dot's width (10 pixels at
the theme's middle size on a 1920 by 1080 screen, 4 at its smallest and 16 at its largest), with
round ends and corners, over a faint dark edge (`#1A171A` at 35%) a quarter of the line's width
wider on each side, so it shows on light and dark slides alike. The presenter view draws the same
lines over its copy of what is on show, and the phone over its copy of the slide.

A line has nothing in the slide, terminal or page to be fixed to, so it is fixed to the screen, in
the same fractions as the dot. When what is under the lines changes they would sit over the wrong
thing, so they are taken away instead: on another slide or screen, a video or demo opened or
closed, the demo moved to another step or a step run, the demo browser shown or hidden, the
terminal's lines moving (output pushing them up, a scroll, or a mark step scrolling back to the
text it marks), and the demo browser's page
scrolling or its window changing size. A bullet coming in on a page with `build: true` moves
nothing, so lines stay through it, and through a blanked screen. Otherwise they stay until the
phone's Clear (`clear-drawing`); they do not fade. They are never written into a page, a file or an
export: they exist only in the presenting windows and the demo browser's page.

**A gap in the positions.** Bluetooth sometimes holds packets back for a moment. A line goes on
across a gap shorter than the 500 ms that hides the dot: the next draw packet for the same line
is joined to the last with a straight piece, which over a gap that short is barely longer than the
pen moved anyway. After 500 ms with nothing, the dot is hidden and the line being drawn ends. If
draw packets for the same line then come again, they start a new piece of it where the pen is now,
rather than a straight stroke across the slide from where it stopped. The phone's link keeps only
the newest packet while one waits to go, so a lift may be replaced by the point packet after it;
because a point packet ends a line too, a lost lift never joins one line to the next.

**What the phone shows.** The phone draws its own lines over its copy of the slide, from the
positions it sent, and clears them on Clear, on another slide or screen, on another demo or demo
step, and when presenting ends or the connection is lost for good. It is not told when the laptop
takes lines away because a terminal or a web page moved under them; while a demo is on show the
phone shows no slide, so there is nothing for its lines to be drawn over then.

**Why the dot glides.** Packets reach the laptop in 15 ms slots, when the two radios meet, so
now and then two arrive together after a 30 ms wait. Drawn where each packet says, the dot
would stutter; drawn moving part of the way towards the newest position on each frame, it moves
smoothly.

**Where the marks are drawn.** Each surface draws the pointer over what it shows: the presenting
windows over the slide, the terminal and the video, and a script inside the demo browser's page
over the page. Never a see-through window over everything (summary, section 11, "The phone
remote"). The phone sends the same packets whatever is on show.

Each presenting window, the room's and the presenter view, draws the dot over its own copy of what
is on show, so the presenter sees it where the room does. Across and down are fractions of the
slide's frame; over a demo's terminal, of the terminal's characters, so the dot is on the same
character in both windows although the presenter view draws them smaller; over a video, of the
picture as it is fitted in its player. Nothing is drawn while the room's screen is blanked, nor over
the room's copy of the demo browser's page, where the page draws the dot and the lines itself. The
dot's width is the theme's smallest to largest size by `size`, in pixels on a 1920 by 1080 screen,
scaled with what is shown as a slide is (`apps/desktop/src/view/pointer-layer.ts`); a line's is a
quarter of the dot's when it started (`packages/server/src/page-layer.ts` draws them in the page
the same way).

## Slide pictures

When presenting starts (or when a phone first says `hello` during a presentation whose pictures
have not been made, because no phone was connected), burfdeck has its measurer draw every screen
of the layout set being presented (the presentation set, unless the window's
switcher chose another), as `pnpm export` and `render_slide` draw them, at 720 pixels wide, as
JPEGs. They are made once per presentation: a deck is not edited while it is presented, so they
are never sent again for an edit. They are JPEGs of quality 90: on the sample decks, 31 to 44 KB a
slide on average and 54 KB at most, drawn in about 85 ms each.

**The order.** The slide on show first, then any a phone asked for again, then the next three,
then the rest in order from the start. When the presenter moves, the slide now on show and the
three after it go next, if the phone does not have them. A picture once started is always
finished before another starts (a picture takes well under a second), so chunks of two pictures
never mix. The one exception is a new set, when presenting starts again: the old set's picture
under way is dropped, and the new `pictures` message tells the phone to throw it away.

**A phone that connects while a picture is on its way** receives that picture's remaining chunks
(BlueZ sends every notification to every phone subscribed), but is sent the `pictures` message
only once that picture has ended, before the next one starts. Until then it throws the chunks
away; it is sent that picture again later, with the rest it lacks. So a `pictures` message is
never sent in the middle of a picture.

**A chunk** is one notification on Pictures: a 4-byte header, then as much of the JPEG as the
rest of a notification holds, up to MTU − 9 bytes and never more than 508 (see "Why a
notification carries less than a write": Bluetooth's own 5 bytes and the header's 4). At MTU 517
or 518, 508 bytes.

| Bytes | Field | Meaning |
|---|---|---|
| 0–1 | slide | the slide's number as its footer shows it, from 1 |
| 2–3 | chunk | the low 15 bits: the chunk's place in the picture, from 0. The top bit (`0x8000`): set on the picture's last chunk |

Little-endian, as the pointer's. The phone joins a picture's chunks in order, and has the whole
JPEG when the chunk with the top bit arrives. Chunks that arrive before any `pictures` message,
or for a slide beyond the set's `slides`, are thrown away.

**The phone keeps only a picture that reads.** Every chunk arriving is not enough: on the paired
Pixel each chunk arrived, 2 bytes short, and the phone saved every picture damaged. So before it
keeps a finished picture, the phone walks the JPEG's structure (each part before the picture data
says its length, so a lost byte puts the next marker in the wrong place) and checks that the
tables its frame and scans name are there (`apps/android/.../protocol/JpegCheck.kt`). A picture
that fails is not saved, and is asked for again with `picture-again`, once. The check cannot see a
byte lost inside the compressed picture data; only drawing it would. A slide picture's opening
parts are longer than a chunk (849 bytes on the sample deck), so damage at every chunk's end is
always caught. A chunk shorter than the one before it is not taken as damage, since burfdeck makes
its chunks smaller part-way through a picture when a phone with a smaller link joins.

Slide 12, chunk 3, and its last chunk, number 97:

```
0C 00 03 00  <508 bytes of JPEG>
0C 00 61 80  <the rest, up to 508 bytes>        0x8061: last, chunk 97
```

**Why the slide and chunk rather than one running count.** Counting chunks across the whole set
would be the obvious sequence number, but pictures are not sent in a fixed order: the slide on
show goes first, wherever the presenter is. A running count would then need a message for each
picture saying where it began, sent apart from the chunks themselves. Naming the slide in each
chunk takes the same four bytes and needs nothing else.

**Acknowledging, and never flooding.** The phone sends `ack` with how many chunks it has received
on this connection, after every 16th chunk and after each picture's last chunk. burfdeck never
has more than 48 chunks sent and not yet acknowledged; with several phones, it counts against the
one furthest behind. The phone counts from when it subscribed and burfdeck from its `hello`, so
the phone's count may run a few chunks ahead; burfdeck takes a count beyond what it sent as all of
it, and at worst the link carries a window's worth extra once. Without that, burfdeck would hand BlueZ chunks faster than the radio sends
them, BlueZ's queue would fill and drop them, and a state message would wait behind the whole
queue. With it, a state message waits behind at most 48 chunks, about a third of a second. The
numbers 16 and 48 are the ones the research check used; they lost nothing and kept the link full.

**Speed.** On the Pixel 10 Pro, 74 to 80 KB a second: a 40-slide deck at 40 KB a slide arrives in
about 20 seconds, and the slide on show and the next few in the first second or two.

**Where it is built.** The server draws one slide's picture when asked (`remote-picture` in
`apps/desktop/src/protocol.ts`); `apps/desktop/src/remote-pictures.ts` asks for them from the app's
main process and keeps a presentation's set; `apps/desktop/src/picture-sender.ts` chunks, orders
and paces them, knowing nothing of Bluetooth: the Bluetooth service hands it a way to send a State
message and a way to send a chunk, and passes on the phones' `hello`, `ack` and `picture-again`.

**After a drop**, the phone's `hello` names the set and the slides it has, and only the others
are sent. A picture that did not join up is asked for again with `picture-again`.

## Installing the app

The phone app is not in the Play Store. Each release on the
[Releases page](https://github.com/outcrop-solutions/burfdeck/releases) carries it beside the
AppImage, as `burfdeck-remote-<version>.apk` with a `.sha256` file to check it arrived whole
(`sha256sum -c burfdeck-remote-<version>.apk.sha256`). Copy it to the phone, open it, and let
Android install apps from wherever it was opened (the browser or the file manager); Android asks
once.

A later release installs over an earlier one and keeps the phone's settings, as long as two
things hold. Every release is signed with the same key, the burfdeck release key, because Android
installs an update only if it is signed by the same key as the copy on the phone. And every
release carries a higher version code, the whole number Android compares, because it refuses to
go back to a lower one. The code is worked out from the version, so it cannot be forgotten:
major × 1,000,000 + minor × 10,000 + patch × 100, plus 99 for a release or, for a pre-release
such as 0.3.0-beta.2, the number at the end of its label. So 0.3.0-beta.1 is 30001 and 0.3.0 is
30099, and every release is higher than the ones before it
(`apps/android/app/build.gradle.kts` says what the build refuses to keep that true).

A copy built with `pnpm android` is signed with Android's own debug key instead, which differs
on every computer. Remove it before installing a release; Android will not install one over the
other in either direction.

### Making the release key

A person makes the key once, and keeps it for as long as the app is published. It is not in
the repository and never may be: whoever holds it can publish an update that every installed
copy accepts as burfdeck's. `pnpm promote` refuses to publish a key file
(`scripts/publish-forbidden.txt`), and `apps/android/.gitignore` keeps one out of commits.

```sh
mkdir -p ~/.config/burfdeck/keys && chmod 700 ~/.config/burfdeck/keys
keytool -genkeypair -keystore ~/.config/burfdeck/keys/burfdeck-release.jks -storetype PKCS12 \
  -alias burfdeck -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=burfdeck"
```

keytool asks for a password; a PKCS12 keystore has one password for the store and the key.
10,000 days is about 27 years, as Android recommends, since the key cannot be changed later
without every phone removing the app and installing it again.

Back the key up at once, the file and its password together, somewhere other than the computer
it was made on (a password manager takes both). Losing it is permanent: no release could then
install over the copies already on people's phones.

### Signing a release

`pnpm release <version>` (`scripts/release.sh`) builds the APK with that version, signs it, checks
the signature with Android's `apksigner`, and writes the checksum beside it, into
`apps/android/app/build/release/`. It reads the key from four environment variables:

| Variable | What it is |
|---|---|
| `BURFDECK_ANDROID_KEYSTORE` | The keystore file, as a full path, such as `~/.config/burfdeck/keys/burfdeck-release.jks` |
| `BURFDECK_ANDROID_KEYSTORE_PASSWORD` | Its password |
| `BURFDECK_ANDROID_KEY_ALIAS` | The key's alias. Only needed if it is not `burfdeck` |
| `BURFDECK_ANDROID_KEY_PASSWORD` | The key's password. Only needed if it differs from the keystore's |

Without the first two it stops before building anything and says what to set. It never falls
back to an unsigned APK, which no phone installs, or to the debug key, whose copies would block
every real release from installing over them. `pnpm release <version> --no-apk` builds only the
AppImage, for trying one on a computer without the key or the Android SDK; a published release
(`--publish`) always carries the APK, so `--publish` refuses `--no-apk`.

A release published from the public repository's "Run workflow"
(`.github/workflows/appimage.yml`) reads the key from two of that repository's secrets:
`BURFDECK_ANDROID_KEYSTORE_BASE64`, the keystore file in base64, and
`BURFDECK_ANDROID_KEYSTORE_PASSWORD`. To set them:

```sh
base64 -w0 ~/.config/burfdeck/keys/burfdeck-release.jks \
  | gh secret set BURFDECK_ANDROID_KEYSTORE_BASE64 -R outcrop-solutions/burfdeck
gh secret set BURFDECK_ANDROID_KEYSTORE_PASSWORD -R outcrop-solutions/burfdeck
```

The second command asks for the password. The workflow writes the keystore to the runner's
temporary folder, outside the checkout, for the one build, and deletes it afterwards.

## Changing this contract

Both sides say which version of this contract they speak (`protocol` in `hello` and `welcome`),
1 here. Adding a message or a field keeps the version: each side ignores what it does not know,
so an older phone works with a newer burfdeck and the other way round, missing only the new
part. A change that would make an older side misread something (a field that means something
else, a different packet layout, a different UUID) is a new version, and burfdeck tells a phone
on the other version to update (`access`, `update-phone` or `update-burfdeck`).

The messages here are not the messages burfdeck's own parts pass each other
(`apps/desktop/src/protocol.ts`). Those change with nearly every pull request, and include
editing pages, which a remote must never do. burfdeck turns these into those, in the one place
that serves the phone, so the phone app can stay as it is while burfdeck changes.

## What was measured, and what was not

Measured on 18 December 2026, with a throwaway check kept outside the repository: a Node script
offering a Bluetooth service through BlueZ 5.88 on the development laptop, as an ordinary user
with no setup, and a bare Android app on a Pixel 10 Pro running Android 17.

- **Settings granted**: MTU 517, the 2M radio mode, the fastest connection interval.
- **Pointer**: 60 positions a second for 15 seconds, 900 of 900 arrived, none out of order, about
  15 ms from phone to laptop. The longest wait between two arrivals was 31 to 32 ms; none was
  over 50 ms, where a stutter would show.
- **Pictures**: 2 MB in 24 to 26 seconds, 74 to 80 KB a second, nothing lost, as 510-byte chunks
  acknowledged every 16.
- **Range**: the same beside the laptop and at about 20 feet.

Not verified: pairing and encryption (the check connected without pairing), which desktop
Bluetooth agents show the pairing number, other laptops' Bluetooth adapters, a large hall, a room
full of phones, Android before 17, and whether BlueZ's quicker sending route (`AcquireNotify`)
would make pictures faster (burfdeck does not use it; see "Allowing a phone").

Checked since, when the burfdeck side was built (issue 230): BlueZ 5.88 on the development laptop
accepts burfdeck's service, with its encryption flags, and its advertisement with the laptop's
name, from an ordinary user (`apps/desktop/src/remote/bluez.test.ts`). Not yet checked with a
phone: pairing through the desktop's agent, and every message over the air.

Checked since with a Pixel 10 Pro on Android 17: it paired through the desktop's agent (the
six-digit number on both screens) and said `hello` over the encrypted link. That test found that
burfdeck wrote the phone down under the private address it first connected under, not its
identity address ("Allowing a phone", "Which address", says what changed). That the change works
with the real phone, pairing afresh, is not yet checked.

Checked since with the same Pixel, paired, with the laptop's Intel adapter: all 36 pictures of
the sample lecture arrived, but every one was damaged. Slide 2's JPEG was 17,787 bytes on the
laptop and 17,719 on the phone: 2 bytes lost at the end of each of its chunks but the last, 34 of
them, the first at byte 509. burfdeck had sized chunks from the MTU of 518 that BlueZ reported,
and each arrived 513 bytes long, what a notification of several in one packet carries at that
MTU ("Why a notification carries less than a write" gives the cause in BlueZ's code). burfdeck
now sizes every notification to fit, and the phone refuses a picture that does not read. That
the pictures now arrive whole on the real phone is not yet checked.
