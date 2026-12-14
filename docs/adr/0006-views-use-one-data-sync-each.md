# Views use one Data Sync each

Participants at different levels need different pictures of the same Scenario: a chief at headquarters doesn't need every company on scene, which a battalion chief does. The goal is to declutter, not to restrict: anyone may still see more. TAK Server has no per-subscriber filter on a Data Sync, so a Participant sees all of a Data Sync's content or none of it. TAK Clients can filter by type, but that is set by each Participant and can't be driven by the Scenario.

So a Scenario can name up to 8 **Views** (format 6), and each View is published to its own Data Sync, named `<Data Sync name>-<View name in CamelCase>`. Each item (Actor or timeline event) lists the Views that show it; with no list it shows in all of them. A Participant subscribes to the Data Sync for their role, or to several.

Each CoT message carries one `<marti><dest mission="..."/></marti>` per Data Sync it belongs to, and is sent once. Checked against the TAK Server 5.6 source (`StreamingEndpointRewriteFilter`, `MissionServiceDefaultImpl`): the server adds the content to every named mission, and delivers it to the union of their subscribers, each once, because mission names and subscriber uids are kept as sets.

## Considered options

- **One Data Sync, with TAK Client filters.** No setup for the Author, but each Participant has to configure filters by hand, and filters work on CoT type, not on role.
- **Nested Views** (Company sees everything Incident does, and so on). Simpler to tag, but roles don't nest cleanly: a company officer needs the hydrant, the chief at HQ doesn't, and the chief needs the press staging area, the company doesn't. Ticking Views per item covers both.
- **Groups instead of Data Syncs.** TAK Server groups restrict access, which isn't the goal, and need a server administrator.

## Consequences

- A Scenario with three Views makes three Data Syncs per Run. The Presenter app creates, clears, deletes and recovers them together, and lists the name for each View so Participants know which to join.
- Content goes to TAK Server once per message whatever the number of Views; the server does the fan-out.
- A Scenario with no Views behaves exactly as before, and is written in the oldest format that holds it, so older Presenter apps still play it.
- Removing an item at Reset sends the delete to every Data Sync the item was sent to.
- Not yet checked on a real TAK Server: that ATAK shows an item once when its user is subscribed to two Views that both hold it.
