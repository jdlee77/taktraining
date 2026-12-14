# Fire and incident icons come from our own iconset, with a 2525C fallback

Public safety trainers need fire apparatus and incident places (ICP, staging, triage, spot fires) on the map. MIL-STD-2525C's Emergency Management symbols have no CoT types, so TAK Clients can't draw them from a type (ADR-0004). TAK Clients do draw icons from an iconset: a zip of images that ATAK, WinTAK and CloudTAK import, referred to in CoT as `<usericon iconsetpath="UID/group/file.png"/>`. The iconsets that ship with ATAK don't have documented UIDs or icon names that we could find, so the project draws its own: 38 original icons in `src/iconset.ts`, under a fixed UID.

The iconset format follows the ATAK CIV source (`UserIconSet`, `UserIcon`, `ImportUserIconSetSort`, `IconsMapAdapter`; the public repository was archived in May 2025): `iconset.xml` at the zip root with camelCase attributes (`uid`, `name`, `version`, `skipResize`, `defaultGroup`, `defaultFriendly`...), one `<icon name="file.png" type2525b="..."/>` per icon, and the images in a folder per group. ATAK scales icons to 32 by 32 pixels, so they're drawn at that size.

## Consequences

- An Actor or marker keeps its CoT `type` and gains an optional `icon` (Scenario format 5). Every icon has a fallback 2525C type: ATAK falls back to the 2525C icon for the type when the iconset isn't installed, so a Scenario still plays on any device, just with standard symbols.
- Participants' devices need the iconset imported once. The Builder makes the zip in the browser (Download the iconset); `scripts/build-iconset.mjs` makes the same zip for a TAK Server administrator. The Presenter doesn't push it: TAK Server can distribute files, but that's a separate decision.
- The UID must never change, or Scenarios and installed iconsets stop matching. A changed icon keeps its file name; ATAK matches icons by UID and file name only.
- Not yet checked on a real device: that ATAK, WinTAK and CloudTAK import the zip, and that the fallback looks as expected.
