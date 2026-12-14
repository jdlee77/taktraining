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

**Path**:
Where and when an Actor moves: a start point, Legs through waypoints to an end point, and what the Actor does at the end (hold, disappear, go stale, loop or reverse). Drawn freehand or snapped to roads.
_Avoid_: Route (an ATAK route object), track, trajectory

**Leg**:
One stretch of a Path between two waypoints, with its own speed (or a pinned arrival time) and, for air Actors, altitude. A Leg can be a Wait (staying put for a time) or an Orbit (circling a point).
_Avoid_: Segment, step

**Follower**:
An Actor that moves along another Actor's Path a fixed time behind it, as in a convoy. Changing the leader's Path moves its Followers.
_Avoid_: Formation member, child, clone

**Route**:
An ATAK route object a Scenario places on TAK Clients, which Participants see in their route list and can navigate. Not how an Actor moves.
_Avoid_: Path (an Actor's movement)

**Shape**:
A circle, rectangle, polygon or line a Scenario places on TAK Clients, such as a boundary or an area of interest.
_Avoid_: Drawing, overlay, graphic

**Alert**:
An emergency an Actor raises on TAK Clients (911, Ring The Bell, In Contact, Geo-fence Breached), until it is cancelled.
_Avoid_: Emergency (as a noun for the item), alarm, notification

**Chat Message**:
A GeoChat message sent at a set time in an Actor's name, seen only by the Scenario's Data Sync subscribers.
_Avoid_: Message (on its own), text, inject

**Cue**:
A named point in a Scenario's timeline that the Presenter can jump forward to.
_Avoid_: Marker (taken by TAK), checkpoint, chapter, bookmark

**Anchor**:
The location a relocatable Scenario is placed around, chosen by the Presenter when a Run starts. A Scenario is either relocatable (positions relative to the Anchor) or fixed (absolute coordinates).
_Avoid_: Origin, center, reference point

**Lasting Event**:
A timeline event whose effect stays on TAK Clients (an Actor's position, a marker or Shape appearing or being removed, an Alert starting or being cancelled). When a Cue jump skips one, its result is still applied.
_Avoid_: Stateful event, persistent event

**Momentary Event**:
A timeline event that only matters when it happens (a Chat Message). When a Cue jump skips one, it is dropped.
_Avoid_: Transient event, notification

**Scenario Builder**:
Where an Author builds, previews and checks a Scenario, then exports it as a file the Presenter app imports.
_Avoid_: Editor, designer, studio

**Test Run**:
A Run of an unfinished Scenario, started from the Scenario Builder on the Presenter's tablet, to check it on real TAK Clients.
_Avoid_: Preview (which only plays on the Builder's own map), dry run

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
A named, subscribable collection of content on a TAK Server. Each Scenario has one (or one per View), visible to the Presenter's groups and read-only for Participants; its Runs publish into it, so only Participants subscribed to it see the Run. Its name defaults to the Scenario's name in CamelCase and can be changed until it is created. Deleting it clears it first, then removes it from the TAK Server.
_Avoid_: Mission (the TAK Server API's name; ambiguous with military missions), feed, channel

**View**:
What one role in a Scenario sees, such as Command, Incident or Company. Each View has its own Data Sync; each item shows in every View unless the Author picks some. Views declutter rather than restrict: a Participant can subscribe to any of them.
_Avoid_: Layer, filter, role (a Participant's role is theirs; the View is what it sees), Team (taken by Team Role)

**Embedded Server**:
A minimal TAK Server built into the platform, for when no TAK Server is available.
_Avoid_: Built-in server, mock server
