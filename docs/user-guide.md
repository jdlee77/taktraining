# Building Scenarios: a user guide

This guide walks you through building a training Scenario by hand in the **Scenario Builder**, from an empty map to a zip the Presenter app can play. Most screenshots come from one worked example, **Downtown pursuit**:

- A suspect vehicle drives through a city centre and stops.
- Two patrol cars follow it.
- A police helicopter arrives and orbits the stop.
- A cordon route, a perimeter and a staging area appear.
- A patrol car raises an **In Contact** alert, and the units send chat messages.

You can follow along and build the same Scenario, or build your own.

The last part of the guide, [Writing scenario.yaml by hand](#appendix-writing-scenarioyaml-by-hand), covers the file format for people who would rather use a text editor.

## Contents

1. [Words used in this guide](#1-words-used-in-this-guide)
2. [Opening the Builder](#2-opening-the-builder)
3. [A tour of the screen](#3-a-tour-of-the-screen) (and [on a phone](#on-a-phone))
4. [Quick start: the Scenario wizard](#4-quick-start-the-scenario-wizard)
5. [Set up the Scenario](#5-set-up-the-scenario)
6. [Add an Actor](#6-add-an-actor)
7. [Draw the Actor's Path](#7-draw-the-actors-path)
8. [Speed, timing and how the Path ends](#8-speed-timing-and-how-the-path-ends)
9. [Waypoint details: waits, arrival times, altitude, orbits](#9-waypoint-details-waits-arrival-times-altitude-orbits)
10. [Air Actors](#10-air-actors)
11. [Followers, convoys and flights](#11-followers-convoys-and-flights)
12. [Markers](#12-markers)
13. [Routes](#13-routes)
14. [Shapes](#14-shapes)
15. [Alerts and Chat Messages](#15-alerts-and-chat-messages)
16. [Views: what each role sees](#16-views-what-each-role-sees)
17. [The timeline, preview and Cues](#17-the-timeline-preview-and-cues)
18. [Measure and Snap](#18-measure-and-snap)
19. [Importing KML, KMZ and GPX](#19-importing-kml-kmz-and-gpx)
20. [Settings](#20-settings)
21. [Issues](#21-issues)
22. [Saving, exporting and sharing](#22-saving-exporting-and-sharing)
23. [Building on the tablet](#23-building-on-the-tablet)
24. [Tips for good training Scenarios](#24-tips-for-good-training-scenarios)
25. [Keyboard and touch reference](#25-keyboard-and-touch-reference)
- [Appendix: Writing scenario.yaml by hand](#appendix-writing-scenarioyaml-by-hand)

---

## 1. Words used in this guide

| Word | Meaning |
|---|---|
| **Scenario** | A scripted exercise: Actors, the things that happen over time, and Cues. It's saved as a folder or zip holding `scenario.yaml`. |
| **Run** | One play-through of a Scenario, started and Reset by the Presenter. |
| **Presenter** | The person running the Scenario from the Presenter app (or the command line). |
| **Participant** | A person watching on a TAK Client (ATAK, CloudTAK, …) who is subscribed to the Scenario's Data Sync. |
| **Actor** | Something that moves and reports its position, such as a vehicle, aircraft, person or boat. TAK Clients show it as a symbol. |
| **Path** | The line an Actor moves along. It is made of waypoints joined by Legs. |
| **Follower** | An Actor that drives another Actor's Path a set number of seconds behind it. |
| **Marker** | A symbol that doesn't move, such as a command post or rally point. |
| **Route** | A navigable route that Participants find in their Routes list. A Route has named checkpoints. |
| **Shape** | A circle, rectangle, polygon or line drawn on Participants' maps. |
| **Alert** | An emergency alert sent from an Actor: 911, Ring The Bell, In Contact or Geo-fence Breached. |
| **Chat Message** | A message from an Actor that arrives in All Chat Rooms. |
| **Cue** | A named moment the Presenter can jump forward to during a Run. |
| **Anchor** | The point a Relocatable Scenario is placed around. The Presenter chooses it before each Run. |
| **Side** | A Builder-only group, such as Patrol or Suspect, that colours and organises items while you build. Participants never see Sides. |

Times are written as offsets from the start of the Run: `+04:10` means four minutes ten seconds in.

---

## 2. Opening the Builder

You can open the Builder in any of three ways:

- **Hosted page.** Open the address where the Builder is hosted, for example your Netlify or GitHub Pages site. This is the easiest way.
- **From the zip.** Unzip the Builder zip and open `builder.html` in Chrome, Edge, Safari or Firefox. When it's opened as a file, the Builder uses CARTO's street map, because OpenStreetMap refuses pages opened from a file.
- **On the tablet.** In the Presenter app, tap **Build**. See [Building on the tablet](#23-building-on-the-tablet).

The Builder needs the internet only for:

- Map tiles.
- **Snap to roads**.

Your work is saved automatically as a **draft** in this browser, on this device. To keep a copy or move it to another device, use **Export zip**.

The first time you open the Builder, and whenever the draft is empty, a card over the map offers:

- The **Wizard** (see [Quick start: the Scenario wizard](#4-quick-start-the-scenario-wizard)).
- **Add an Actor**, to build it yourself.
- **Open the sample**.

---

## 3. A tour of the screen

![The whole Builder screen](user-guide/01-builder-overview.png)

**Header (top).** From left to right:

- The Scenario's name.
- **Drafts**: switch between, create and delete drafts.
- **Open zip**: edit an exported Scenario again.
- ↶ ↷: Undo and Redo.
- **Issues**, with a count of problems.
- ⚙ **Settings**.
- **Export KML**: a drawing of the Scenario for Google Earth or ATAK (see [section 22](#22-saving-exporting-and-sharing)).
- **Export zip**.

**Side panel (left).** It has three tabs:

- **Scenario**: name, description, placement, Sides and Cues.
- **Items**: everything in the Scenario, plus the buttons that add things.
- **Selected**: the editor for whatever you selected last.

**Map (centre).** The map tools across the top are:

- **Select**: pick and drag things. This is the normal mode.
- **Draw**: draw a Path or Route freehand.
- **Tap points**: place waypoints one tap at a time.
- **Measure**: distances and bearings.
- **Snap**: when on, points you drop land exactly on nearby points.

**Timeline (bottom).** It has:

- Play/pause, preview speed and the playhead clock (`+04:10 / +06:16` means the playhead is at 4:10 of a 6:16 Scenario).
- **+ Cue here**.
- One lane per item, with Cues shown above the ruler.
- **Lanes** and **List** switch between the bar view and an event list.

### On a phone

On a phone (a screen narrower than about 600 pixels, or shorter than about 500, as a phone is on its side), the Builder rearranges itself so the map gets the room:

![The Builder on a phone: the map, the Selected sheet, and the timeline list](images/builder-phone.jpg)

- **Header**: the Scenario's name, ↶ ↷, and **⋯**, which holds Drafts, Open zip, Issues, Settings, Export KML and Export zip. A red or amber number on ⋯ means Issues has something to show.
- **Tab bar (bottom)**: **Map**, **Scenario**, **Items**, **Selected** and **Timeline**. Scenario, Items and Selected open as a panel that slides up over the map. Tapping something on the map or in Items opens **Selected** on it.
- **The panel**: drag its handle up or down to make it taller or shorter, or tap the handle to switch between half and full height. Tap **Map**, or the open tab again, to put it away. It also gets out of the way by itself when you choose Draw, Tap, Measure, Add marker or Place Anchor, so you can use the map.
- **Playback bar**: play, preview speed, the clock and a slider to move the playhead. **Timeline** opens the full timeline, as a **List** at first: tap an event to jump to it. **Lanes** is still there, though dragging bars is easier on a bigger screen.
- **Map**: pinch to zoom; the + and − buttons are hidden. Waypoints are bigger, so they're easier to grab.
- **With the phone on its side**, the panel slides in from the left instead, so the map stays visible beside it.
- **Dialogs** (the symbol picker, Settings, Drafts) fill the screen.
- **The wizard** takes the whole screen. On its **Places** step it shrinks to a strip at the bottom so you can tap the places on the map.

Building a whole Scenario on a phone works, but for long timelines and detailed Paths a tablet or laptop is more comfortable.

---

## 4. Quick start: the Scenario wizard

The quickest way to a working Scenario is the **wizard**. It asks a few questions, has you tap the important places on the map, and builds a complete draft: Actors with timed Paths snapped to roads, Followers, markers, Routes, Shapes, alerts, Chat Messages and Cues. The result is an ordinary draft, so everything after this section still applies when you want to change it.

![The start card](user-guide/17-wizard-start.png)

Open the wizard in one of two ways:

- **Wizard** on the card shown over an empty map.
- **Drafts → Wizard**.

On the tablet, it's in the **Build** screen in the same places.

The wizard always makes a **new draft**. The draft you had open is dimmed on the map while the wizard runs, and it isn't changed.

### Step 1: Type

![Choosing a type](user-guide/18-wizard-type.png)

| Type | What it builds |
|---|---|
| **Vehicle pursuit** | A suspect drives off and pursuing units follow. It ends with a stop, a crash (a crash-site marker) or the suspect running on foot, then a perimeter. |
| **Patrol or convoy** | A convoy drives a Route with checkpoints (SP, CP1…, RP). It can halt at a contact point, where a suspicious vehicle or enemy appears. |
| **Incident and perimeter** | Units respond from different directions to an incident. A staging area and a command post are set up, and the units form a perimeter circle. |
| **Search** | The search area is split into sectors, and each team sweeps its sector in lanes. One team diverts to the missing person when they're found. |
| **Casualty and medevac** | A casualty calls 911 and an ambulance reaches them. With air support, a helicopter lands at an LZ, takes the casualty, and flies to the hospital. |
| **Wildfire** | A fire grows downwind in four stages. Engines go to the flanks, a hand crew and a dozer build line (shown as lines when it's done), and a spot fire appears. With air support, a helicopter makes water drops and an air tanker lays a retardant line. |
| **Custom** | You name the Actors, choose what each one is, and tap where each starts and ends. Each one is timed to reach its end by a beat you choose. |

### Step 2: Basics

![The basics](user-guide/19-wizard-basics.png)

- **Name**.
- **What should Participants learn?** This becomes the description the Presenter sees.
- **Placement**:
  - **Fixed** follows real roads.
  - **Relocatable** uses straight lines around an Anchor, so the Presenter can play it anywhere.
- **Length** in minutes.
- **The number of units**.
- **Who's playing**: law enforcement, fire, EMS, military or search and rescue. This sets the symbols and callsigns:

  | Service | Units | Air |
  |---|---|---|
  | Law enforcement | PATROL-1, PATROL-2… | AIR-1 |
  | Fire | ENGINE-1, CREW-1… | HELITACK-1 |
  | EMS | MEDIC-1… | MEDEVAC-1 |
  | Military | ALPHA-1… | EAGLE-1 |
  | Search and rescue | SAR-1… | RESCUE-1 |

- **Air support**: a helicopter or aircraft arrives and works over the scene.
- **Chat Messages**: units report what's happening.
- **Alert at the climax**: a unit sends an emergency alert at the key moment.

### Step 3: Details

Questions for the type you chose. For a pursuit, they are:

- Whether the suspect is in a vehicle or on foot.
- How it ends.
- How long before the first unit joins.

For other types, they include the number of checkpoints, the perimeter radius, the spacing between search lanes, and the wind direction and final size of a wildfire. For **Custom**, you name the story's beats here.

### Step 4: Places

![Tapping the places](user-guide/20-wizard-places.png)

The wizard asks for each place in turn ("Tap where the suspect starts") and puts a pin where you tap.

- To find the area first, type a town, street or `lat, lon` in **Find**. The search uses OpenStreetMap's place search.
- Drag a pin to move it, or use **Move** to tap the place again.
- Places marked *optional* (the command post, staging area, landing zone, water source and so on) can be **skipped**. The wizard then works them out from the others.

As soon as there's enough to go on, a preview of the Scenario appears on the map.

### Step 5: Story

![The story beats](user-guide/21-wizard-story.png)

The type's story beats are spread across the length you chose. Each beat becomes a **Cue** 10 seconds before it, and the Actors' arrival times are **pinned**, so each beat happens on time. Once Paths are snapped to roads they can be much longer than the straight line. Then an Actor appears earlier so it can keep its arrival time at a sensible speed. If even that isn't enough, its arrival time is dropped and it arrives a little late, rather than racing.

Type a new time (`4:30`) to move a beat. **Space them out again** undoes your changes.

### Step 6: Summary

![The summary](user-guide/22-wizard-summary.png)

Everything the wizard will build, by kind:

- **Untick** anything you don't want. Leaving out an Actor also leaves out its Followers, alerts and Chat Messages.
- **Change the text** of any Chat Message.
- Tap **Build it**.

With a Fixed Scenario, building snaps the ground Paths and Routes to roads, which needs the internet. If snapping isn't possible, the draft is still built with straight lines. **Issues** then lists each Path to snap later: select it and tap **Snap to roads**.

![The built draft](user-guide/23-wizard-built.png)

The draft opens on **Items**. Press ▶ to watch it, then refine it with everything described below. The wizard's answers are saved with the Scenario.

> On the tablet, the app's back button steps back through the wizard; from the first step, it leaves the wizard.

### Let Claude ask the questions (optional)

Instead of picking a type and answering the wizard's own questions, you can describe the Scenario in your own words and have **Claude** ask what it needs to know, one question at a time, the way an experienced exercise planner would. It needs your own Anthropic API key (see [Getting an Anthropic API key](#getting-an-anthropic-api-key)); without one, the Type step says so and everything else works as before.

![Describing the Scenario](user-guide/24-wizard-describe.png)

1. On the **Type** step, describe the Scenario: what happens, how it ends, who's playing, and what they should learn. For example: *"A stolen car pursuit through town that ends with the driver running into a park, with a helicopter joining halfway. Patrol officers new to ATAK."*
2. Tap **Ask Claude**. A **Questions** step appears.

![A question from Claude](user-guide/25-wizard-question.png)

3. Each question comes with a short reason and Claude's **recommended** answer at the top. Tap it, tap one of the other answers, or type your own and tap **Send** (or press Enter).
4. Claude asks at most about eight questions. Tap **Enough, build it** at any time: Claude fills in whatever is still open with its recommendations.
5. When Claude has what it needs, the wizard goes straight to **Places**. Claude never chooses places on the map itself, but it may note what each place should be, shown under the place as *Claude: …*. Tap the places as usual.

![Places, with Claude's notes](user-guide/26-wizard-places-ai.png)

6. **Story** shows the beats as Claude named and timed them, with its Chat Message for each beat. **Basics** and **Details** show the answers it filled in. Change anything, then **Build it** as usual.

Good to know:

- Claude only fills in the wizard's answers: the type, name, purpose, length, who's playing, how many units, air support, chat, the alert, the type's options, and the story beats' names, times and chat lines. The wizard still builds the draft, so the result always opens cleanly.
- Your description and answers are saved with the Scenario, under the wizard's answers.
- Picking a type card yourself after asking Claude leaves Claude's questions behind (the wizard asks first).
- Each question is one request to Anthropic, billed to your API key. If Claude can't be reached, the key is refused, or Claude declines, the wizard says so and you can try again or carry on by hand.

### Getting an Anthropic API key

The Builder talks to Claude with an **Anthropic API key**, a code that starts with `sk-ant-`. You only need one for **Ask Claude**; everything else in the Builder works without it.

1. **Make an Anthropic Console account.** Go to **console.anthropic.com** and sign up or sign in. This account is separate from a claude.ai chat subscription: a Claude Pro or Max plan doesn't include API use, and its sign-in doesn't give you a key.
2. **Add credit.** Under **Billing**, buy some prepaid credit. The API is pay-as-you-go, and a key doesn't work until the account has credit.
3. **Set a spend limit (recommended).** Under **Limits**, set a monthly limit, so a forgotten or leaked key can't run up a large bill.
4. **Create the key.** Under **API Keys**, choose **Create Key** and give it a name you'll recognise, such as *TAK Training Builder*. Copy the key straight away: the Console shows it only once.
5. **Add it to the Builder.** Click **⚙**. Under **Claude (optional)**, paste the key into **Anthropic API key**, choose a **Model**, and click **Save**. Afterwards only the key's first and last characters are shown, so you can tell which key is saved.

What to expect:

- **Models.** **Claude Sonnet 5.5** (the default) is fast and costs less. **Claude Opus 5.5** is more thorough and costs more.
- **Cost.** Each question Claude asks is one request. A whole wizard conversation is usually a few cents with Sonnet; the Console's **Usage** page shows exactly what you've spent.
- **Where the key is kept.** Only in the browser you saved it in: each browser, computer and tablet needs it entered separately, and it isn't in exported zips or drafts. The Builder sends it only to Anthropic, to ask Claude the wizard's questions.
- **Shared computers.** Anyone who uses that browser profile can use your key. On a shared computer, click **Forget key**, then **Save**, when you're done.
- **If a key leaks**, delete it under **API Keys** in the Console and create a new one. A deleted key stops working at once.
- **If the wizard says the key was refused**, check that you pasted all of it, that the account has credit, and that the key hasn't been deleted.

---

## 5. Set up the Scenario

![The Scenario tab](user-guide/02-scenario-tab.png)

1. **Name** the Scenario in the box at the top of the screen. The name becomes the zip's file name and the default Data Sync name: "Downtown pursuit" gives `TAKTrainingDowntownPursuit`.
2. Add a **Description**. The Presenter sees it when choosing a Scenario, so say what happens and what Participants should notice.
3. Choose the **Placement**:
   - **Fixed**: the Scenario plays exactly where you build it. Choose this when Paths follow real roads, or when the place matters (a real building, a real airfield).
   - **Relocatable**: the Presenter places the Scenario around an **Anchor** before each Run, so the same Scenario can be played anywhere. Use **Place Anchor** (⌖) to set the point you design around; everything is stored as metres east and north of it. Choose this for generic drills: a patrol square, a search pattern, a convoy demo.

   You can switch later. Paths that you snapped to roads keep their shape, but they won't follow roads in a new place, and Issues warns about it.
4. Add **Sides** with **Add Side**, for example *Patrol*, *Suspect* and *Air*. Each Side has a colour. Sides only organise your work: they colour lanes and group items in the Items list, and they're never sent to TAK Clients.
5. **Cues** can be added here or from the timeline. See [Cues](#cues).

> **Tip:** Decide on Fixed or Relocatable first. Fixed is right for most real-world, road-based exercises. Relocatable is right for "demonstrate a feature anywhere" Scenarios.

---

## 6. Add an Actor

1. Open **Items** and tap **Add Actor**. The symbol picker opens.

   ![The symbol picker](user-guide/03-symbol-picker.png)

2. Choose the **Affiliation** at the top of the picker: Friendly (blue), Hostile (red), Neutral (green) or Unknown (yellow). It changes the colour and frame of every symbol in the picker.
3. Find the symbol in one of these ways:
   - **Search** by name: "police", "helicopter", "drone", "ambulance", "sheriff", "SWAT", "bomb squad".
   - **Public safety** groups symbols the way responders look for them: law enforcement, tactical and special response, EMS and medical, search and rescue, hazmat and CBRN, public works, air support, marine, civilian vehicles, and facilities.
   - **Browse** every MIL-STD-2525C symbol by kind (air, ground, sea, subsurface, special operations, space), plus ATAK's own markers.
4. Tap the symbol. The Actor is added and selected, ready for you to draw its Path.

In the example:

- `SUSPECT-1` is a hostile civilian vehicle.
- `PATROL-1` and `PATROL-2` are friendly law enforcement units.
- `AIR-1` is a friendly civilian helicopter.

Under **Selected**, give the Actor:

- A **callsign**: the name Participants see beside the symbol. Keep it short and in capitals, the way radio callsigns are written.
- A **Side**.
- Optionally, a **Team Role** and **colour**. With them, TAK Clients show the Actor as a TAK user (a coloured team dot with a role such as Team Lead, RTO or Medic) rather than as a unit symbol. Use this to simulate people carrying ATAK.
- Optionally, **remarks**: text Participants see when they tap the Actor.

> **Fire resources and incident places** (engines, crews, dozers, helitack, the ICP, staging, triage, spot fires...) have their own icons: see [Fire and incident icons](#fire-and-incident-icons-the-tak-training-iconset) below.

![The Items tab](user-guide/04-items-tab.png)

### Fire and incident icons: the TAK Training iconset

MIL-STD-2525C, the symbol set TAK Clients draw from a CoT type, has no fire apparatus and no incident places. The Builder adds them as an **iconset**: a set of icons that ATAK, WinTAK and CloudTAK can import and then draw by name.

![Fire resources in the symbol picker](user-guide/27-iconset-picker.png)

In the symbol picker, choose **Fire resources: iconset** or **Incident places: iconset** (both under Public safety), or just search ("engine", "dozer", "command post", "staging", "triage"):

| Fire resources | Incident places |
|---|---|
| Fire engine, brush engine, ladder truck, water tender, chief / command vehicle, rescue unit, hazmat unit, firefighter, hand crew, dozer, helicopter (helitack), air tanker, air attack / lead plane, fire drone | Fire, spot fire, point of origin, incident command post (ICP), emergency operations center (EOC), staging area, incident base, camp, helibase, helispot / landing zone, drop point, lookout, safety zone, evacuation / assembly point, road block, water source, shelter, fire station, triage area, casualty collection point, hazardous materials, hazard / incident, structure threatened, structure destroyed |

Each icon also carries a standard symbol, shown in brackets in the picker (a fire engine is a utility vehicle, a hand crew an engineer unit). That symbol is what TAK Clients **without** the iconset draw, so a Scenario still plays everywhere. For fire resources the **Affiliation** buttons change that symbol; the icon itself is always red.

**Put the iconset on Participants' devices** before the exercise, once per device:

1. In the symbol picker, tap **Download the iconset**. You get `taktraining-iconset.zip` (on the tablet, the app asks where to save it).
2. Copy it to each device and import it:
   - **ATAK**: Import → Local SD, then pick the zip. ATAK recognises it as an iconset by the `iconset.xml` inside.
   - **CloudTAK** and **WinTAK**: use their own iconset import.
3. Or ask your TAK Server administrator to push it to everyone.

Don't rename the zip's contents or edit `iconset.xml`: Scenarios find the icons by the iconset's ID. **Export zip** reminds you when a Scenario uses these icons.

The [wizard](#4-quick-start-the-scenario-wizard) uses them too: with Fire playing, engines, crews, dozers, helitack and air tankers get fire icons, and command posts, staging, the incident, spot fires, search bases and landing zones get incident icons.


The **Items** tab lists everything grouped by Side. Tap an item to select it, which also centres the map on it.

---

## 7. Draw the Actor's Path

With the Actor selected, draw its Path in either of two ways:

- **Draw**: drag with a finger, stylus or mouse along the way you want it to go. When you lift, the stroke is simplified into waypoints that stay within 5 m of your line for ground Actors, or 50 m for air Actors. The **detail** slider in the Actor's editor changes this: more detail gives more waypoints and a closer fit.
- **Tap points**: tap the map once per waypoint. This works better for straight legs and precise turns. Tap **Select** (or press Escape) when you're done.

Two fingers pan and zoom the map while you draw.

![An Actor's Path](user-guide/05-actor-path.png)

### Editing the Path

| To | Do this |
|---|---|
| Move a waypoint | Drag it (in **Select** mode). |
| Add a waypoint | Tap the line between two waypoints. |
| Delete a waypoint | Long-press it, or right-click it. Or select it and tap **Delete waypoint**. |
| Redraw part of the Path | **Draw** from one existing waypoint to another. The part between them is replaced. |
| Extend the Path | **Draw** starting at its last waypoint. |
| Start over | **Clear** in the Path section, then draw again. |

The editor shows the Path's **length** and **how long it takes** at the set speeds.

### Snap to roads

Hand-drawn lines cut corners. **Snap to roads**, under the Path in the editor, moves the waypoints onto the nearest roads and adds every bend between them.

1. Draw the Path roughly, with a waypoint at each turn you care about.
2. Choose **Driving** or **Walking**.
3. Tap **Snap to roads**.

Things to know:

- Each waypoint keeps its speed, wait, arrival time and name. The bends added between them are plain waypoints.
- It needs the internet while you build. The result is ordinary waypoints, so playing the Scenario never needs the internet.
- **Undo** puts the Path back as it was. You can still drag any point afterwards.
- It uses the public OpenStreetMap routing services, which allow light use only. For regular use, set your own service under ⚙ (see [Settings](#20-settings)).
- It suits **Fixed** Scenarios. In a Relocatable one, the roads won't be there when the Presenter moves the Anchor, and Issues warns about it.

In the example, SUSPECT-1's rough eight-point drawing became 44 waypoints along real streets.

---

## 8. Speed, timing and how the Path ends

Under **Selected**, the Actor's editor sets:

- **Appears at**: when the Actor first shows on TAK Clients. Before that, it doesn't exist. Leave it at `+00:00` for Actors that are there from the start. In the example, AIR-1 appears at `+01:00`, so the "Air unit arrives" Cue is the moment Participants first see it.
- **Speed**: in km/h, or knots for air and sea Actors. Under ⚙ you can use mph or knots for everything. Speeds are realistic: a car at 50 km/h takes the time a car would.
- **At the end**: what happens after the last waypoint:

  | End | Effect |
  |---|---|
  | **Hold** | Stays at the last point, still reporting. This is the default. |
  | **Disappear** | Removed from TAK Clients. |
  | **Go stale** | Stops reporting. TAK Clients grey it out, as they do for a lost contact. |
  | **Loop** | Jumps back to the start and goes round again (best when the Path ends where it starts). |
  | **Reverse** | Drives back along the Path to the start, then out again. |

The Actor's bar on the timeline shows when it's present. Waypoints appear as ticks on the bar, and waits appear as gold blocks.

---

## 9. Waypoint details: waits, arrival times, altitude, orbits

Select a waypoint in either of two ways:

- Tap it on the map.
- Tap its row in the Actor's waypoint table.

The **Waypoint** editor opens at the top of the panel. Use ‹ and › to step through the waypoints, and ✕ to close the editor.

![Editing a waypoint](user-guide/06-waypoint.png)

- **Speed from here**: a new speed from this waypoint on. For example, the suspect slows into the city centre, or a patrol speeds up on the highway. Leave it empty to keep the speed set earlier. A greyed number shows the speed currently in effect.
- **Wait here**: stop for this many seconds before carrying on. In the example, the suspect stops for 20 seconds at the far end, so the "Vehicle stopped" chat makes sense.
- **Arrive at (pin)**: pin the time the Actor reaches this waypoint. The Legs since the last pinned waypoint (or the start) go exactly as fast as they need to. Pins are the easiest way to choreograph several Actors: pin the meeting point for each one, and they all arrive together whatever their Paths look like. If a pin can't be met (for example, it's before the previous one), Issues says so. Clear it to go back to the set speed.
- **Altitude**: in feet above sea level. It's used for air Actors (see below).
- **Orbit**: for air Actors. See [Air Actors](#10-air-actors).

---

## 10. Air Actors

Air Actors (any symbol in the air dimension) work the same way, with these differences:

- A drawn air Path starts at **1,000 ft**. Set each waypoint's **Altitude** to climb or descend.
- Speeds are in **knots**.
- **Orbit this waypoint, then carry on**: the aircraft circles the waypoint at a **Radius** (metres) for a time (**For**), **Clockwise** or **Counter-clockwise**, then continues along the Path. Use it for helicopters over a scene, a drone watching a building, or a fixed-wing aircraft holding.
- To hover, use **Wait here**.

![An orbit on the helicopter's second waypoint](user-guide/07-air-orbit.png)

In the example, AIR-1:

1. Appears at `+01:00`.
2. Flies to the stop at about 1,000 ft.
3. Orbits it at 400 m for 4 minutes.
4. Leaves.

On the timeline, the orbit shows as the hatched part of its bar.

---

## 11. Followers, convoys and flights

Often several Actors move together: a convoy, a pursuit, or a flight of aircraft. Instead of drawing each Path, make them **Followers**.

![PATROL-1 following SUSPECT-1](user-guide/08-follower.png)

**Convoy** (or **Flight**, for air Actors) in the leader's editor adds a number of Followers, so many metres apart. They copy the leader's symbol and Side, and you can change those afterwards.

To make an existing Actor a Follower:

1. Select it.
2. Under **Movement → Moves**, choose **Following** and the leader's callsign (for example **Following SUSPECT-1**).
3. Set **Seconds behind its leader**.

A Follower:

- Drives its leader's Path `delay` seconds behind, with the same speeds and waits.
- Appears when it reaches the leader's start point.
- Moves with the leader: when you change the leader's Path, the Followers change too.
- Ends the way its leader's Path ends.

You can also drag a Follower's bar on the timeline to change how far behind it is.

To make a Follower independent again, choose **Along its own Path**. It gets its own copy of the Path, which you can then edit.

In the example, PATROL-1 follows SUSPECT-1 by 15 seconds and PATROL-2 by 30 seconds, so they arrive at the stop one after the other.

---

## 12. Markers

Markers are fixed symbols: a command post, rally point, objective, roadblock or casualty collection point.

1. In **Items**, tap **Add marker** and pick a symbol.
2. Tap the map where it goes. Drag it later to move it.
3. Under **Selected**, set:
   - Its **callsign**.
   - **Appears at**.
   - Optionally, **Removed at** (empty means it stays until Reset).
   - Optional **remarks**.

In the example, `COMMAND POST` is there from the start.

---

## 13. Routes

A Route is a planned route that Participants find in their TAK Client's **Routes** list. They can open it, see its checkpoints, and navigate it.

![A Route with named checkpoints](user-guide/09-route.png)

There are two ways to create one:

- **Add Route** in Items, then **Draw** or **Tap points**, like a Path.
- Select an Actor and tap **Make a Route from this Path**. This shows Participants the route an Actor is about to take. If you change the Path later, Issues warns that they no longer match, and **Copy the Path again** brings the Route back in line.

In the Route's editor:

- **Name** the points that should be **checkpoints**, for example SP (start point), CP1 and RP (release point). Unnamed points just shape the line. The first and last points are always checkpoints.
- Choose the travel **method** (driving, walking, flying, swimming, watercraft), the **direction** (infil or exfil) and the **colour**.
- **Snap to roads** works here too.
- Set **Appears at** and, optionally, **Removed at**.

In the example, the *Cordon route* SP → CP1 → RP appears at `+03:20`, as the patrols are told where to set the cordon.

---

## 14. Shapes

Shapes mark areas and lines: a perimeter, a search box, a no-fly zone, a phase line.

![A circle and a rectangle](user-guide/10-shape.png)

1. In **Items**, tap **Add Shape** and choose the kind:
   - **Circle**: drag from the centre outwards, or draw round the area.
   - **Rectangle**: drag from one corner to the opposite one.
   - **Polygon**: draw round the area, or tap the corners.
   - **Line**: draw it, or tap the points.
2. Set its **label**, **line colour**, and optionally a **fill** colour and **opacity**.
3. Set **Appears at** and, optionally, **Removed at**.

To change a Shape, drag its corners or points. To resize a circle, drag the handle on its edge.

In the example:

- **Staging area** (a rectangle) appears at `+03:00`.
- **Perimeter** (a 350 m circle round the stop) appears at `+04:00`, matching the "Perimeter set" Cue.

---

## 15. Alerts and Chat Messages

### Alerts

An alert makes TAK Clients sound their alarm and show the alert at the Actor's position, as if that person had pressed their emergency button.

You can add one in either of two ways:

- **Send an alert** in an Actor's editor.
- **Add alert** in Items.

Then choose:

- **From**: the Actor sending it.
- **Alert**: **911**, **Ring The Bell**, **In Contact** or **Geo-fence Breached**.
- **Starts at**.
- **Cancelled at**.

The alert is sent again every 15 seconds until it's cancelled, and it follows the Actor if it moves.

### Chat Messages

A Chat Message arrives in **All Chat Rooms** for everyone subscribed to the Data Sync, from the Actor you choose. Add one with **Send a Chat Message** in an Actor's editor, or **Add Chat Message** in Items. Write the **text** and set the time.

![Previewing the alert and chats](user-guide/11-preview-alert-chat.png)

In the preview, alerting Actors glow red and recent Chat Messages appear over the map's top-right corner.

In the example:

- AIR-1 reports "Eyes on SUSPECT-1, northbound on Florida Ave." at `+02:00`.
- PATROL-1 reports "Vehicle stopped. Setting perimeter." at `+04:05`.
- PATROL-1 raises **In Contact** from `+04:10` to `+05:30`.

> When the Presenter jumps to a Cue past a Chat Message, that message is skipped rather than sent late. Everything else (positions, markers, shapes, alerts) is brought up to date.

---

## 16. Views: what each role sees

In a real incident, people at different levels watch different things. A chief at headquarters follows the big picture; the battalion chief on scene tracks every company; a company officer cares about their own crew and the hazards near them. **Views** let one Scenario give each of those roles its own, less cluttered picture.

- Each View gets its **own Data Sync**. A Participant subscribes to the one for their role.
- Each item (Actor, marker, Route, Shape, alert, Chat Message) shows in **every View** until you say otherwise.
- Views don't hide anything from anyone who wants it. A Participant can subscribe to more than one View's Data Sync, and sees each item once.

### Set up Views

1. Open **Scenario → Views**.
2. Choose a set under **Start from**, or tap **Add View** for each role. There are four sets:

   | Set | Views |
   |---|---|
   | Fire and EMS | Command, Incident, Company |
   | Law enforcement | Command, Supervisor, Patrol |
   | Military | Higher HQ, Company, Platoon |
   | ICS | EOC, Incident Command, Operations, Division |

3. Rename any View to suit your organization, such as "Battalion chief". A Scenario can have up to 8.

Below the list, the Builder shows the Data Sync each View will use, such as `TAKTrainingStructureFire-Command`. The Presenter can change the first part, but the View's name always ends it.

Deleting a View keeps its items: they just stop being sent to that Data Sync.

### Choose what an item shows in

Select an item. Under **Shows in**, untick the Views that don't need it.

For example, in a structure fire:

| Item | Command | Incident | Company |
|---|---|---|---|
| Battalion chief's vehicle | ✓ | ✓ | ✓ |
| Engine 1 | | ✓ | ✓ |
| Hydrant marker | | | ✓ |
| "Working fire" Chat Message | ✓ | ✓ | |
| Engine 1's 911 alert | | ✓ | |

An item has to show in at least one View. If no one needs it, delete it.

### Check what each View shows

In **Items**, set **Show** to a View, such as "Company View". The Items list and the timeline then show only what that role will see, and the map dims everything else. Set it back to **Everything** to see the whole Scenario.

### In the Presenter app

When a Scenario has Views, the Presenter app lists each View with its Data Sync name, so the Presenter can tell each Participant which one to subscribe to. **Start**, **Create**, **Clear** and **Delete** work on all of them at once. The command line does the same with `--data-sync`.

> **Tip:** Give out the Data Sync names before the Run starts: tap **Create** in the Presenter app, and Participants can subscribe while you set up.

---

## 17. The timeline, preview and Cues

The timeline is where you check and adjust timing.

### Lanes

There is one lane per item.

| To | Do this |
|---|---|
| Change when a marker, Route, Shape or alert appears or ends | Drag either end of its bar, or the whole bar. |
| Move an Actor's appear time | Drag its bar. |
| Change a Follower's delay | Drag its bar. |
| Move the playhead | Drag along the ruler. |
| Select an item | Tap its lane. |

### Preview

- ▶ (or the **Space** key) plays the Scenario on the map at the chosen speed (1× to 10× or more).
- While it plays, Actors move, items appear and disappear, alerts glow and chats appear, as Participants will see them.
- Pause anywhere and look. Selecting a timed item, such as an alert, in the Items list moves the playhead to its time.

### List

**List** shows every event in time order: appearances, arrivals, waits, markers, alerts, chats and Cues. Use it to check the story reads in the right order.

![The event list](user-guide/12-timeline-list.png)

### Cues

Cues are named moments the Presenter can **jump forward** to during a Run. Use them to:

- Skip quiet stretches ("Air unit arrives").
- Go straight to the part being taught ("Perimeter set").
- Restart a section in a later Run.

To add one, move the playhead and tap **+ Cue here**, then name it. Or add it under **Scenario → Cues**. Cues show as gold tags above the ruler, and you can drag them.

When the Presenter jumps, everything that would have happened in between is applied, so TAK Clients end up as if the Run had played through.

> **Tip:** Put a Cue just *before* each key moment, not on it, so Participants see the moment happen.

---

## 18. Measure and Snap

**Measure** (map toolbar) shows the distance and true bearing between points you tap, and the total.

- Right-click or long-press to undo the last point.
- Choose another tool to finish.
- Distances are in km, or miles or nautical miles when ⚙ uses mph or knots.

![Measuring](user-guide/14-measure.png)

Use it to check standoff distances, perimeter sizes or how far a unit has to travel.

**Snap** (on by default): when you drop a point within a fingertip of a marker, another waypoint, a Route point or a Shape's corner, it lands exactly on it. This makes it easy to:

- End a Path at a marker.
- Start a Route at an Actor's waypoint.
- Line Shapes up with each other.

Turn it off when you want to place points freely near other things.

---

## 19. Importing KML, KMZ and GPX

**Import KML/GPX** (under **Items**) brings in existing planning work: lines, areas and points from Google Earth, from ATAK exports (KML or KMZ), or from a GPS (GPX).

![Import options](user-guide/16-import.png)

Choose what each kind of feature becomes:

- **Lines become**:
  - **Routes**.
  - **Actors moving along them**, with the symbol you choose and **Speed where the file has no times**.
  - **Lines (Shapes)**.
  - **Leave them out**.
- **Areas become** polygons, or can be left out.
- **Points become** markers, or can be left out.

A **recorded track** (a GPX track, or a KML `gx:Track` with times) becomes an Actor that moves at the speeds it was recorded at. This is a quick way to replay a real patrol or flight.

Imported items appear at the playhead, so move the playhead first if they should appear later.

---

## 20. Settings

⚙ opens Settings.

![Settings](user-guide/15-settings.png)

- **Map**: choose one of:
  - **OpenStreetMap** (the default).
  - **CARTO streets**.
  - **Esri satellite imagery**, good for rural and maritime work.
  - **Custom**: your own XYZ tile URL with `{z}`, `{x}` and `{y}` in any order, plus its attribution.

  If OpenStreetMap shows "Access blocked" (it refuses pages opened from a file), the Builder switches to CARTO by itself and says so.
- **Speeds in**: each Actor's usual unit (km/h on land, knots in the air and at sea), or mph or knots for everything. Distances follow this setting.
- **Driving / Walking routing service**: the OSRM-compatible service used by **Snap to roads**. Leave these empty to use the public OpenStreetMap services, which are for light use only. Set your own if you snap a lot, or need to snap without reaching the public internet.

- **Claude (optional)**: your **Anthropic API key** and the **Model** the wizard uses to ask questions (see [Let Claude ask the questions](#let-claude-ask-the-questions-optional)):
  - Get a key at console.anthropic.com (step by step: [Getting an Anthropic API key](#getting-an-anthropic-api-key)). Paste it and tap **Save**. Afterwards only its first and last characters are shown; type a new one to replace it.
  - **Model**: **Claude Sonnet 5.5** (the default: fast, lower cost) or **Claude Opus 5.5** (more thorough).
  - **Forget key**, then **Save**, removes it.

  The key is kept in this browser only and is sent only to Anthropic. Anyone who can use this browser profile can use it, so forget it on a shared computer.

Settings are kept in this browser, separately from drafts.

---

## 21. Issues

**Issues** in the header counts problems as you work.

![Issues](user-guide/13-issues.png)

- **Errors** stop the Scenario being exported (or added to the library, Test Run or saved on the tablet). Examples:
  - An Actor with no Path.
  - An arrival pin that can't be met.
  - Something removed before it appears.
  - A Follower following itself round in a circle.
- **Warnings** are worth a look but don't block anything. Examples:
  - A Route that no longer matches the Path it was made from.
  - Snapped Paths in a Relocatable Scenario.

Tap an issue to select what it's about. "No issues. Ready to export." means you're done.

---

## 22. Saving, exporting and sharing

- **Drafts** save automatically in this browser. Use **Drafts** to switch between Scenarios, start a **New Scenario**, or delete old ones. Drafts don't move between browsers or devices, and clearing the browser's site data deletes them.
- **Export zip** downloads `<name>.zip` containing `scenario.yaml`. This is the file to keep, back up, email or put in a shared drive.
- **Open zip** loads an exported Scenario back into the Builder as a draft, to edit it again.
- **Export KML** downloads `<name>.kml`: a drawing of the Scenario for Google Earth, ATAK, WinTAK or a GIS tool. Use it for briefings, for planning maps, or to check the Scenario over satellite imagery. The Presenter app can't play a KML file; keep the zip for that.

### What the KML holds

| Folder | What's in it |
|---|---|
| **Actor Paths** | Each Actor's Path as a line in its Side's colour (or its symbol's colour). Air Actors' lines are drawn at their altitude. |
| **Actor movement** | Each Actor as a timed track (`gx:Track`). In Google Earth, drag the time slider to watch the Actors move at their real speeds, with waits, orbits and Followers. A looping Path holds one lap. |
| **Markers** | Each Marker as a point with its remarks. |
| **Routes** | Each Route as a line, with its named checkpoints (and SP and VDO at the ends). |
| **Shapes** | Circles, rectangles and polygons as filled areas; lines as lines. A circle is drawn as a 72-sided polygon. |

Times in the file count from the moment you export it, as if the Run started then. Markers, Routes and Shapes appear and disappear on the time slider at their times. Alerts, Chat Messages and Cues aren't in the KML: they only mean something during a Run.

If the draft has errors under **Issues**, the KML still saves, but without the **Actor movement** folder.

On the tablet, **Export KML** asks where to save the file, as **Save zip** does. To see it in ATAK, use **Import → Local SD** and choose the file.

To play the Scenario, open the Presenter app on the tablet and tap **Import Scenario (.zip)**. Then:

1. Choose the Scenario.
2. Set the Anchor (Relocatable Scenarios only).
3. Check the Data Sync name.
4. Tap **Start**.

---

## 23. Building on the tablet

In the Presenter app, **Build** opens the same Builder full-screen. It has three extra buttons:

- **Add to library**: puts the Scenario straight into the app's Scenario list. Adding the same draft again updates it.
- **Test Run**: plays the draft onto real TAK Clients through the tablet's TAK Server connection, without adding it to the library.
  - It uses its own Data Sync, the Scenario's name with `Test` on the end, so a test never touches the one Participants use.
  - Start it and watch on a phone running ATAK.
  - When you're done, tap **Reset**, then **Back to the Builder** to keep editing.
- **Save zip** (in place of Export zip): saves the Scenario where you choose, to share with another tablet.

**← Presenter** returns to the console.

While a Run is live, the back button and **Back to the Builder** are blocked, because leaving would stop the Run with its items still on TAK Clients.

> **Recommended workflow:** Build on a laptop (bigger screen, mouse). Export the zip. Import it on the tablet. Do a Test Run with one ATAK device. Make small fixes in **Build** on the tablet. Add to library.

---

## 24. Tips for good training Scenarios

- **Write the story first.** List the five or six moments Participants should notice, with rough times. Build towards those moments, and give each one a Cue.
- **Keep it short.** Five to ten minutes is plenty for most demonstrations. Use Cues rather than long quiet stretches.
- **Use realistic speeds and distances.** Participants judge what they see against real life. Use **Measure** and the Path's duration.
- **Choreograph with pins, not speeds.** Pin arrival times at meeting points and let the Builder work out the speeds.
- **Use Followers for anything that moves together.** One Path to edit, and the group stays together.
- **Name things the way they'd be called on the radio.** Callsigns like `PATROL-1` and `AIR-1`, and checkpoints like `SP`, `CP1` and `RP`.
- **Tidy up as you go.** Remove markers, Shapes and Routes when they stop mattering, and choose disappear or go stale at the end of a Path, so maps don't fill with clutter.
- **Preview at 10×, then watch at 1×.** 10× catches ordering mistakes; 1× shows what Participants will actually feel.
- **Do a Test Run on a real ATAK device** before using a Scenario with a group.
- **Keep the zip.** Drafts live only in one browser.

---

## 25. Keyboard and touch reference

| Action | Keyboard / mouse | Touch |
|---|---|---|
| Undo / Redo | Ctrl+Z / Ctrl+Shift+Z (⌘ on Mac) | ↶ / ↷ |
| Play / pause preview | Space | ▶ |
| Finish a tool, close a dialog | Escape | **Select**, or the app's back button |
| Delete a waypoint or point | Right-click | Long-press |
| Pan / zoom while drawing | Mouse wheel, or switch to Select | Two fingers |
| Undo the last Measure point | Right-click | Long-press |

---

## Appendix: Writing scenario.yaml by hand

The Builder writes the same file you can write in a text editor. A Scenario is a folder (or a zip of one) holding `scenario.yaml`. Writing by hand is useful for generating Scenarios from scripts, reviewing changes in git, or making exact numeric changes.

### Top level

```yaml
version: 6                    # file format; 6 is current
name: Downtown pursuit
description: >
  What happens and what Participants should notice.
placement: fixed              # or relocatable
actors: [...]                 # things that move
timeline: [...]               # things that happen at set times
cues: [...]                   # moments the Presenter can jump to
views: [...]                  # optional (format 6): what each role sees, one Data Sync each
builder: {...}                # Builder-only settings (Sides, design Anchor); ignored when playing
```

- **`version`**: use `6` if you use Views, `5` for iconset icons, `4` for Routes, Shapes, alerts or Chat Messages. Older versions are still read. A file from a newer Builder tells the Presenter the app needs updating.
- **`placement`**:
  - `fixed`: positions are `{ lat, lon }`.
  - `relocatable`: positions are `{ east, north }`, in metres from the Anchor the Presenter sets.

### Times

Any `at`, `until`, `appear`, `arrive` or `duration` can be written in three ways:

- `"+MM:SS"`, quoted.
- `"+HH:MM:SS"`, quoted.
- A plain number of seconds.

### Actors

```yaml
actors:
  - id: suspect-1             # unique; used by follow, alert and chat
    callsign: SUSPECT-1       # shown on TAK Clients
    type: a-h-G-E-V-C         # CoT type: hostile ground civilian vehicle
    # icon: 7f1e61be-f2f4-4b91-baad-b21f63da404b/Fire/engine.png   # optional (format 5): an iconset icon, drawn instead by TAK Clients that have the iconset
    appear: "+00:00"          # optional; default 0
    remarks: Stolen silver sedan.   # optional
    team: { role: Team Lead, color: Cyan }   # optional: show as a TAK user (roles: Team Member, Team Lead, HQ, Sniper, Medic, Forward Observer, RTO, K9)
    path:
      speed: 13.9             # metres per second (13.9 m/s ≈ 50 km/h)
      points:
        - { lat: 27.9440, lon: -82.4580 }
        - { lat: 27.9475, lon: -82.4575, speed: 8 }      # slower from here on
        - { lat: 27.9520, lon: -82.4590, wait: 20 }      # stop 20 s
        - { lat: 27.9560, lon: -82.4600, arrive: "+04:00" }  # pinned arrival
      end: hold               # hold | disappear | stale | loop | reverse
```

Each point can have:

| Field | Meaning |
|---|---|
| `speed` | New speed in m/s from this point on. |
| `wait` | Seconds to stop here. |
| `alt` | Altitude in **metres** above sea level (the Builder shows feet). |
| `arrive` | Pinned arrival time; overrides speed for the Legs since the last pin. |
| `orbit` | `{ radius: 400, duration: 240, direction: clockwise }` (`clockwise` or `counterclockwise`). Circle here, then carry on. |

Speeds in the file are always **metres per second**:

| Unit | In m/s |
|---|---|
| 1 km/h | 0.278 |
| 1 mph | 0.447 |
| 1 knot | 0.514 |

A **Follower** has `follow` instead of `path` and `appear`:

```yaml
  - id: patrol-1
    callsign: PATROL-1
    type: a-f-G-U-U-L-C       # friendly law enforcement
    follow: { actor: suspect-1, delay: 15 }   # 15 s behind; ends as its leader does
```

### Timeline events

Each entry has an `at` and **one** of the following event types.

```yaml
timeline:
  - at: "+00:00"
    marker:
      id: cp
      callsign: COMMAND POST
      type: a-f-G-U-U-S-O      # any CoT type (friendly command operations)
      icon: 7f1e61be-f2f4-4b91-baad-b21f63da404b/Incident/icp.png   # optional (format 5): iconset UID/group/file
      position: { lat: 27.9425, lon: -82.4560 }
      remarks: Incident command.
      until: "+06:00"          # optional: removed at

  - at: "+03:20"
    route:
      id: cordon
      name: Cordon route
      method: driving          # driving | walking | flying | swimming | watercraft
      direction: infil         # infil | exfil
      color: "#ffcc00"
      points:
        - { lat: 27.9430, lon: -82.4565, name: SP }
        - { lat: 27.9490, lon: -82.4550 }
        - { lat: 27.9520, lon: -82.4545, name: CP1 }
        - { lat: 27.9570, lon: -82.4580, name: RP }

  - at: "+04:00"
    shape:
      id: perimeter
      kind: circle             # circle | rectangle | polygon | line
      label: Perimeter
      radius: 350              # circle only, metres
      points: [ { lat: 27.9560, lon: -82.4600 } ]   # circle: centre; rectangle: 2 corners; polygon: 3+; line: 2+
      color: "#ff3b30"
      fill: "#ff3b30"          # optional
      opacity: 0.15            # optional

  - at: "+04:10"
    alert:
      id: contact
      actor: patrol-1
      kind: in-contact         # 911 | ring-the-bell | in-contact | geofence-breached
      until: "+05:30"          # cancelled at

  - at: "+04:05"
    chat:
      id: chat-stop
      from: patrol-1
      text: Vehicle stopped. Setting perimeter.
```

Every `until` must come after its `at`. Ids must be unique within their kind. `actor`, `from` and `follow.actor` must name an Actor `id`.

### Views

```yaml
views:
  - { id: command, name: Command }
  - { id: incident, name: Battalion chief }
  - { id: company, name: Company }
```

- Each View is published to its own Data Sync, named after the Run's Data Sync name plus the View's name in CamelCase: `TAKTrainingStructureFire-BattalionChief`.
- Add `views: [incident, company]` to an Actor or to any timeline event (marker, route, shape, alert, chat) to show it only in those Views. Leave it out to show the item in every View.
- `id` is letters, digits, `-` and `_`. Two Views can't share a name once spaces and punctuation are taken out.

```yaml
actors:
  - id: engine-1
    callsign: E1
    type: a-f-G-U-C
    views: [incident, company]
    path: { ... }
timeline:
  - at: "+00:30"
    marker: { id: hydrant, callsign: HYD, position: { lat: 27.951, lon: -82.461 }, views: [company] }
```

### Cues

```yaml
cues:
  - { name: Air unit arrives, at: "+01:00" }
  - { name: Perimeter set, at: "+04:00" }
```

### Checking a hand-written file

You can check a file in either of two ways:

- **In the Builder:** zip the folder and use **Open zip**. If the file is fine, it opens as a draft. If not, you're told which field is wrong. Issues then flags timing problems.
- **With the command line**, which validates the file before playing it.

A complete short example is in [scenarios/convoy-demo/scenario.yaml](../scenarios/convoy-demo/scenario.yaml).

### Common CoT types

| Type | Meaning |
|---|---|
| `a-f-G-U-C` | Friendly ground unit, combat |
| `a-f-G-U-U-L-C` | Friendly law enforcement unit |
| `a-h-G-E-V-C` | Hostile civilian vehicle |
| `a-f-A-C-H` | Friendly civilian helicopter |
| `a-f-A-M-F-Q` | Friendly drone (UAV) |
| `a-n-S-X` | Neutral non-military ship |
| `a-u-G` | Unknown ground track |
| `b-m-p-s-p-i` | Spot / point of interest marker |

The second letter is the affiliation: `f` friendly, `h` hostile, `n` neutral, `u` unknown. The easiest way to find a type is to pick the symbol in the Builder's symbol picker and look at its code.
