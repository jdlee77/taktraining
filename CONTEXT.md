# TAK Training

A platform that plays prepared Scenarios into a TAK environment so that people holding TAK devices can see, and lightly interact with, what TAK can do. It is presenter-driven and does not score anyone.

## Language

### Content

**Scenario**:
A scripted timeline of timed events that, when played, put content (units, markers, routes, alerts, chat, files) onto TAK devices. A static setup is a Scenario whose events all happen at the start.
_Avoid_: Demo, exercise, script, mission

### People and devices

**Presenter**:
The person who runs a Scenario for an audience.
_Avoid_: Operator, instructor, admin

**Participant**:
An audience member whose TAK device is connected while a Scenario plays. They may interact (drop markers, chat) but are not assessed.
_Avoid_: Trainee, student, user

**TAK Client**:
The TAK software on a Participant's device. Supported clients are ATAK, CloudTAK and other TAK-aware clients.
_Avoid_: EUD, device (when the software is meant)

### Infrastructure

**TAK Server**:
The server that relays TAK data between TAK Clients. Normally an existing server that the platform connects to as a client; optionally an Embedded Server.
_Avoid_: Backend, hub

**Embedded Server**:
A minimal TAK Server built into the platform, for when no TAK Server is available.
_Avoid_: Built-in server, mock server
