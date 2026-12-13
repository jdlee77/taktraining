# Data Syncs are read-only for Participants, and owned by the device that created them

Each Scenario's Data Sync is created with TAK Server's `MISSION_READONLY_SUBSCRIBER` default role, so Participants can watch a Run but not change or delete its items. Only the owner can then change the Data Sync, so the creating device keeps the owner token TAK Server returns, which is returned only once and never expires. It sends that token (as `MissionAuthorization: Bearer …`) when adding or removing items.

TAK Server 5.6 also passes on streamed CoT addressed to a Data Sync only if the sending connection's client uid is subscribed with write access. So each CoT connection first sends an identifying event (contact `endpoint`, addressed back to itself) with the same uid that created the Data Sync.

## Consequences

- A Data Sync belongs to one device: the tablet, or a machine running the command line. Another device can't publish into it; it gets an error saying to delete that Data Sync on the TAK Server and start again. Reinstalling the app or wiping its data loses the tokens, with the same remedy.
- Participant Content can't be added to the Data Sync. Participants still interact through ordinary CoT, which their groups see.
- Checked against the TAK Server 5.6 source: `MissionApi` (creation and contents endpoints), `MissionServiceDefaultImpl.getRoleFromToken`, `StreamingEndpointRewriteFilter.processTracksByMissionName` and `SubmissionService.callsignExtractorCallback`.
