# TAK Training

A platform that plays prepared Scenarios into a TAK environment so that people holding TAK devices can see, and lightly interact with, what TAK can do. It is presenter-driven and does not score anyone.

## Language

### Content

**Scenario**:
A scripted timeline of timed events that, when played, put content (units, markers, routes, alerts, chat, files) onto TAK devices. A static setup is a Scenario whose events all happen at the start.
_Avoid_: Demo, exercise, script, mission

**Actor**:
A simulated entity in a Scenario, on the ground, at sea or in the air, with an identity (callsign, symbol, Affiliation) and movement over time. Never a real person.
_Avoid_: Bot, sim unit, track, entity

**Affiliation**:
Whether an Actor or marker is friendly, hostile, neutral or unknown. It sets the frame and colour of its symbol on TAK Clients.
_Avoid_: Side (which is the Author's grouping), team, force

**Team Role**:
The ATAK team role (Team Member, Team Lead, HQ, Sniper, Medic, Forward Observer, RTO, K9) and team colour an Actor shows, so that it looks like a person carrying a TAK device. Optional.
_Avoid_: Role (on its own: ambiguous with Side)

**Side**:
The Author's own grouping of a Scenario's content, such as "Convoy", "QRF" or "OPFOR scouts", for finding and colouring things while building. It is not sent to TAK Clients.
_Avoid_: Team (taken by Team Role), faction, force, Affiliation

**Cue**:
A named point in a Scenario's timeline that the Presenter can jump forward to.
_Avoid_: Marker (taken by TAK), checkpoint, chapter, bookmark

**Anchor**:
The location a relocatable Scenario is placed around, chosen by the Presenter when a Run starts. A Scenario is either relocatable (positions relative to the Anchor) or fixed (absolute coordinates).
_Avoid_: Origin, center, reference point

**Lasting Event**:
A timeline event whose effect stays on TAK Clients (an Actor's position, a marker, a shape). When a Cue jump skips one, its result is still applied.
_Avoid_: Stateful event, persistent event

**Momentary Event**:
A timeline event that only matters when it happens (an alert, a chat message). When a Cue jump skips one, it is dropped.
_Avoid_: Transient event, notification

**Scenario Builder**:
Where an Author builds, previews and checks a Scenario, then exports it as a file the Presenter app imports.
_Avoid_: Editor, designer, studio

### Playing

**Run**:
One play of a Scenario, from start to reset or stop, for one audience. A Scenario can have many Runs; each Run has its own identity.
_Avoid_: Session, playback, instance, execution

**Run Time**:
How far into its Scenario's timeline a Run is. It stands still while the Run is paused, moves faster than real time when the Run is sped up, and jumps forward at a Cue.
_Avoid_: Elapsed time, clock, mission time

**Reset**:
Ending a Run and removing everything that Run put onto TAK Clients; optionally also removing Participant Content.
_Avoid_: Wipe, cleanup, stop

**Clear**:
Removing everything in a Scenario's Data Sync from TAK Clients and from the Data Sync, outside of any Run. For leftovers, such as a Run that was never Reset. Unlike Reset, it isn't tied to one Run.
_Avoid_: Purge, wipe, Reset (which ends a live Run)

### People and devices

**Author**:
The person who builds a Scenario in the Scenario Builder. Often the same person as the Presenter, wearing a different hat.
_Avoid_: Creator, designer, editor, admin

**Presenter**:
The person who runs a Scenario for an audience.
_Avoid_: Operator, instructor, admin

**Participant**:
An audience member whose TAK device is connected while a Scenario plays. They may interact (drop markers, chat) but are not assessed.
_Avoid_: Trainee, student, user

**Participant Content**:
Anything a Participant creates on their TAK Client during a Run (markers, shapes, chat). It is shown live to the Presenter but not kept after the Run.
_Avoid_: User content, inputs

**TAK Client**:
The TAK software on a Participant's device. Supported clients are ATAK, CloudTAK and other TAK-aware clients.
_Avoid_: EUD, device (when the software is meant)

### Infrastructure

**TAK Server**:
The server that relays TAK data between TAK Clients. Normally an existing server that the platform connects to as a client; optionally an Embedded Server.
_Avoid_: Backend, hub

**Data Sync**:
A named, subscribable collection of content on a TAK Server. Each Scenario has one, visible to the Presenter's groups and read-only for Participants; its Runs publish into it, so only Participants subscribed to it see the Run. Its name defaults to the Scenario's name in CamelCase and can be changed until it is created. Deleting it clears it first, then removes it from the TAK Server.
_Avoid_: Mission (the TAK Server API's name; ambiguous with military missions), feed, channel

**Embedded Server**:
A minimal TAK Server built into the platform, for when no TAK Server is available.
_Avoid_: Built-in server, mock server
