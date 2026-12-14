# Data Syncs are read-only for Participants, and owned by the device that created them

Each Scenario's Data Sync is created with TAK Server's `MISSION_READONLY_SUBSCRIBER` default role, so Participants can watch a Run but not change or delete its items. Only the owner can then change the Data Sync, so the creating device keeps the owner token TAK Server returns, which is returned only once and never expires. It sends that token (as `MissionAuthorization: Bearer …`) when adding or removing items.

TAK Server 5.6 also passes on streamed CoT addressed to a Data Sync only if the sending connection's client uid is subscribed with write access. So each CoT connection first sends an identifying event (contact `endpoint`, addressed back to itself) with the same uid that created the Data Sync.

## Consequences

- A Data Sync belongs to one device: the tablet, or a machine running the command line. Another device can't publish into it; it gets an error saying to change the Data Sync name or delete that Data Sync, and start again. Reinstalling the app gives the tablet a new client uid, with the same remedy.
- A device that lost its owner token gets it back. TAK Server keeps the creator's owner subscription, and `GET /Marti/api/missions/{name}/subscription?uid=<creatorUid>` returns it, token included, for the same client uid and TAK Server user; it changes nothing (`MissionApi.getSubscriptionForUser`). This covers a token the app failed to save and, above all, a create that TAK Server answered with an error after making the Data Sync (issue #1). `doInternalCreateMission` answers 500 whenever the new mission's id reads back as 0, though the mission exists and the body still carries the owner token, so the app first looks for the token in any answer to a create.
- The app doesn't subscribe to take a Data Sync back: `PUT .../subscription` would give a device that isn't the creator a read-only subscription as a side effect.
- Any Data Sync the user can see can be archived (`GET .../archive`, a mission package) or deleted. TAK Server lets any user with write access in its groups delete one unless `missionDeleteRequiresOwner` is set, and keeps an archive of each deleted Data Sync in Enterprise Sync. The app clears items off TAK Clients only for Data Syncs it created: another's items might be someone's real data.
- Participant Content can't be added to the Data Sync. Participants still interact through ordinary CoT, which their groups see.
- Checked against the TAK Server 5.6 source: `MissionApi` (creation and contents endpoints), `MissionServiceDefaultImpl.getRoleFromToken`, `StreamingEndpointRewriteFilter.processTracksByMissionName` and `SubmissionService.callsignExtractorCallback`.
