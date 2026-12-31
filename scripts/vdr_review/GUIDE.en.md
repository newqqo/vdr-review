# User manual

[繁體中文](GUIDE.md) · [日本語](GUIDE.ja.md) · [简体中文](GUIDE.zh-CN.md)

The chapters follow the screens of the tool. "Manual" at the top right of the tool opens this same text; it works offline and always matches your version.

## Quick start

**Try seven lines.** [English video](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.en.mp4) · [English kit](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.en.zip) · [Mandarin video](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.zh-TW.mp4) · [Mandarin kit](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.zh-TW.zip). Each kit includes the video. Extract the ZIP and open `START.html`.

1. **Load.** In Chrome or Edge, press "Choose VDR folder". Select the extracted [top folder](#which-folder-to-choose). Enter the incident time if known and press "Load recording".
2. **Listen and type.** Pick a channel, press "Play" and type what you hear. Enter saves a line. Esc pauses or resumes playback.
3. **Save.** Press "Save case" or Ctrl+S. Wait for any download to finish before closing. Keep the latest `.vdr.json` file.

- **[Resume](#picking-up-next-time).** Press "Continue" or pick the same folder. Check the period and press "Load recording". Missing lines? Use "Open case" to load your latest `.vdr.json`.
- **[Have subtitles?](#confirming-imported-lines)** Choose "Import" → "Import SRT". Check the channel, audio and times, then press "Import into M1" (the channel may differ). "Review by ear" pauses after each line. Check it and press Enter or "Confirm line".
- **[Need a draft?](#starting-from-a-transcription-tool)** Choose "Export" → "Other formats" → "Transcription WAV (ZIP)". After download, press Ctrl+S. Keep the time-alignment JSON. Share only the WAV with an authorized transcriber. Import the matching `.srt` and check it by ear.
- **[Two monitors](#second-window).** At the top right, choose "Layout" → "Second window". Drag the new window to the other monitor. By default it shows the map, radar/ECDIS and "Conning". The transcript stays in the main window.
- **[Radar](#radar-and-ecdis-screens) and [telegraph](#conning).** Click radar to enlarge it. "Pop out" moves just radar/ECDIS. "Conning" shows orders and responses. "Events" lists changes by time.
- **[Share](#what-each-export-covers).** Choose "Export" → "Printable transcript". Open the HTML and press Ctrl+P to print or save as PDF. For audio too, choose "Export investigation results (ZIP)".

A browser "upload" prompt asks for read access. The tool reads your files locally. Keep the original VDR export separately.

### Find it by question

| What you want | What to do | More |
| --- | --- | --- |
| Pick up tomorrow | Load the same period. If your progress is missing, choose "Open case" and the latest `.vdr.json` | [Picking up next time](#picking-up-next-time) |
| Go on with another computer | Load the same recording, press "Open case" and choose the latest case file | [Saving the case](#saving-the-case) |
| Have a tool make a first draft | Export a transcription WAV, keep the time-alignment JSON and import the matching SRT | [Starting from a transcription tool](#starting-from-a-transcription-tool) |
| Check the imported lines against the audio | Choose a channel and press "Review by ear". For a silent jump use "Next to confirm" | [Confirming imported lines](#confirming-imported-lines) |
| The time of a line is wrong | Click the line, play to the right place and press "Start = playhead" or "End = playhead" | [Selecting and editing](#selecting-and-editing) |
| A line was left out | Click the line after it and press "+ Line above" | [Selecting and editing](#selecting-and-editing) |
| Something was deleted or changed by mistake | Press "Undo" above the transcript | [Selecting and editing](#selecting-and-editing) |
| Hear one piece over and over | Press "Repeat" above the typing box; press it again to stop | [Typing](#typing) |
| Stop after each piece of speech | Choose "Stop after each" as the way of playing | [Typing, stretch by stretch](#typing-stretch-by-stretch) |
| Speech is hard to make out | Press "Repeat" to hear it again, or tick "Enhanced sound" in "Sound"; write [unclear] for words that stay unclear | [Sound](#sound) |
| A line is on the wrong channel | Press the channel tag at the start of the line (such as M1) and choose another | [Several channels heard together](#several-channels-heard-together) |
| Enlarge a radar or ECDIS screen | Click the screen | [Radar and ECDIS screens](#radar-and-ecdis-screens) |
| Use two monitors | At the top right, choose "Layout" → "Second window" and drag the new window to the other monitor | [Second window](#second-window) |
| When the two ships were closest | Open "AIS targets" and look at "Closest in the period" | [AIS targets](#ais-targets) |
| See the tracks of ships without a VDR recording | Press "AIS files only (CSV / ZIP)", choose the GateHouse files and press "Load recording" | [AIS files without a recording](#ais-files-without-a-recording) |
| Where the telegraph and the rudder are | The ship's state below the playback bar, or "Conning"; the time of each change is in "Events" | [Conning](#conning) |
| Paste into Word | Press "Copy for Word/Excel" in "Export", then paste in Word | [What each export covers](#what-each-export-covers) |
| Which file to hand over | For your manager: "Printable transcript"; for whoever takes over: "Export investigation results (ZIP)" | [What each export covers](#what-each-export-covers) |
| All times are off | By seconds to minutes: correct it with "VDR time"; by hours: change "Display time zone" | [Time correction](#time-correction) |

### The parts of the screen

![The "Transcribing" layout](https://newqqo.github.io/vdr-review/manual/typing.en.png)

1. The playback bar, the timeline and the ship's state.
2. The map with the own ship and the AIS targets.
3. The radar and ECDIS screens.
4. The tool tabs: "Waveforms", "Events", "Conning", "AIS targets" and "Speed & heading". Click one to open it, and again to close it. The ones seldom needed are under "More".
5. The transcript in time order.
6. Where you type; Enter finishes a line.
7. Save case.
8. Change the layout.

## Opening a recording

![The start screen: choose the folder, enter the incident time if you know it, then load](https://newqqo.github.io/vdr-review/manual/start.en.png)

### Which folder to choose

For the seven-line exercise, choose `DEMO_VDR` from the practice kit. The video shows how to open a second window, save three lines, resume on the same or a different computer and export all seven. Both kits include v1.68.1 and use the same AI-generated English bridge dialogue. The Mandarin video uses the Traditional Chinese interface.

To explore the controls, you can also download the [two-minute synthetic sample](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review-sample.zip). Extract it and select `SYNTHETIC_SAMPLE_FURUNO`. Its voices contain no words.

| Source | Folder to choose |
| --- | --- |
| JRC JCY-1800/1850 | The raw folder that contains `Audio` and `Log` |
| JRC JCY-1900 | The raw folder that contains `Internal_Storage` |
| FURUNO VR-7000/7000S | The folder Live Player extracted in Furuno Format, with `block.*` and `Track.txt` |
| FURUNO older models such as the VR-3000 series, per-stream export | The folder with `audio0.*`, `serial.*` and `Track.txt` |
| Highlander HLD-B2 and HLD-S2 (HLD-B export) | The level that holds the hourly folders (10 digits) |
| Per-file exports named `yymmdd,hhmmss,kind,sequence`, such as NSR NVR-9000 | The whole export, with the date folders and the settings folder |
| Danelec download file, also from the Sperry Marine VoyageMaster IV | The folder with the `.vee` file, or drop the `.vee` file on its own |
| Exports with one folder per minute | The level that holds the minute folders (year-month-day-hour-minute) and `sys.ini` |

- Any folder above it also works. When it holds several recordings, the tool lists each one (format, folder, number of audio files and the dates its file names give) and reads only the one you choose; "Choose another" switches to a different one. Several folders dropped together are listed the same way.
- Discs and USB sticks are slow. Copy the folder to the computer's drive first.
- For JRC, the settings, event and check files are read only when they are inside the folder you choose, so choose the whole export and not just the audio level.
- Extract archives first. When no recording is found, the screen says what it saw, with the file count and the most common extensions, and lists the folder to choose for each maker.
- The [format notes](FORMATS.en.md) say what each format's reading is based on, and its limits.

After reading, the start screen lists the number of channels, the recording time, the result of checking the file list, and whether there is navigation data; it also says when there are radar or electronic chart pictures. "Details" gives each channel's number of files, codec and time basis.

Empty or incomplete files, for example after an interrupted copy, are not used: the summary gives their number and the first three names, and "Details" gives the reason. The time of a missing audio file is a gap; a missing navigation data file does not affect the sound. Reading stops only when no audio file can be read; a FURUNO export stops at the first file that is damaged or does not match the check list. Two things do not stop it, and the file is named: an empty audio file is a gap when the export has no check list, and where a sentence is more than 1 minute away from the time of its block, the sentences of that block are not used while its sound is.

The summary also gives the start and end of each period of more than 30 seconds without audio on any channel; when there are more than 3, it gives the 3 longest.

### Time range and time zone

- Leave the time empty to load the whole recording. With an "Incident time", the tool loads a number of minutes before and after it and puts the playback position there; to load everything, press "Full recording" as well. Changing the start or end yourself clears the incident time; if you still want it, type it again afterwards. A blue line marks the incident time on the timeline and in the curves; a saved picture of the curves has it too when the time lies in the part shown. The printable transcript gives the time below its title; the case file and the other exports do not have it.
- To set a start and end, the time zone or a case name, open "Custom range / time zone / case name". Start, end and incident time can be typed without the date, for example `19:10` or `1910`; in a recording longer than a day they need it. If the period goes beyond the recording, the part that was recorded is loaded. At most 180 days can be loaded at a time. "Case name" there begins the name of every exported file and is the title of the printable transcript; left empty, it is the ship's name.
- "Display time zone" there starts at this computer's time zone. When the ship's clock uses another zone, change it to that one (for example +8 for Taiwan; write half an hour as a decimal, 5.5 for +5:30). When you open the same folder again, the zone you entered last time is used; for another folder, check the zone again.
- Once a recording has been found, the tool reads the period shown in the background, so the disk is at work before you press "Load recording"; you then wait less. A changed period is read anew, and one of more than 25 hours only after you press the button. What is read ahead is neither saved nor sent anywhere.

### Adding other data

"Add other data (optional)" is below "Load recording"; choose the files before loading. It takes:

- **AIS tracks**: GateHouse CSV or ZIP files. Times without a time zone are read as UTC in a column named `timestamp_utc`, as +8 in `timestamp_cst`, and otherwise in the "Display time zone". The text may be UTF-8 or Big5. A column name may be followed by its unit in brackets: knots and degrees are read as they are, speeds in m/s or km/h are turned into knots, and a column in any other unit is not read. A ZIP inside the ZIP is read, one level deep. A name, call sign, IMO number or size that stands in a row without a position is given to the whole track of that MMSI; if it changes, the last one sent counts. Rows of base stations, aids to navigation and search and rescue aircraft are not taken for ships. When a ship under way sends exactly the same report again within 30 seconds, only the first counts; a long-range report (message 27, given to 0.1 minute only) is left out when there is another report within 3 minutes. Reports of a ship for the same second and place are put together, each filling in what the other lacks; if they contradict each other, the number of such reports is shown, and which one is used does not depend on the order of the files. Once chosen, the number of positions (the same one twice counts once) and the earliest and latest time are shown, and which of speed, course and heading a file has no column for. Files that cannot be read, and TXT, XLSX, KML and similar files in a ZIP, which are not read, are listed by name; the others are used.
- **Chart layers**: SHP ZIP files of fairways, depth contours, aids to navigation, wrecks and so on, in WGS84 latitude/longitude (TWD97 latitude/longitude will do; TWD67 and others hundreds of meters off are refused where the `.prj` names them; a layer without a `.prj` cannot be checked, so make sure yourself). An incomplete `.shp` is refused; where the attribute table `.dbf` is missing or incomplete, the shapes are drawn and a note says that names are missing. After loading, "+ Charts" above the map adds them too, and so does "Add chart layers (SHP ZIP)" in "Layers". The same file chosen again is not drawn twice; one of the same name with other content takes the place of all its layers. Files for Taiwan can be applied for at the Ministry of the Interior's marine information platform (ocean.moi.gov.tw). The layers are for reference only, not navigational charts, and their data date may differ from the accident date.

Most VDRs record the AIS of other ships, so nothing needs to be added. Some models or exports do not have it; the bottom left of the map then says that the loaded period has no AIS from other ships, and "Add AIS files" adds it on the spot, without loading again.

### AIS files without a recording

With only CSV or ZIP files from GateHouse, the tracks of the ships can be played as well.

1. On the start screen press "AIS files only (CSV / ZIP)" and choose one or more files, or drag them into the window.
2. Fill in "Incident time" to see only the time around it, or leave it empty for all of it. Press "Load recording".
3. Press "Play". It starts at 20×, an hour of tracks in about 3 minutes; 1× to 120× can be chosen.

- There are only the map, the table of ships, the time line and the playback bar, with "Source: AIS" at the top. Sound, transcript, radar, rudder and telegraph have no data and are not shown, and there is no case file.
- Click a ship on the map or in the table to make her the own ship; the next one you click is the other vessel. With an own ship, the table gives range, bearing, CPA and TCPA, and "Closest in the period" the closest time of each ship; see "[AIS targets](#ais-targets)" for how they are worked out. Press "Change own ship" to choose again. A file with only one ship makes her the own ship at once.
- The box above the table finds a name, an MMSI number or a call sign.
- Between two reports the position is estimated along a straight line. When there is no report for more than 200 seconds, the ship stays at the last one and her track is not joined; after 3 minutes she turns faint, and after 10 minutes she is not drawn.
- A ship whose size is known is drawn with the shape of her hull once the map is zoomed in. If she sends no heading, the shape is estimated from the COG at 5 knots or more and has a dashed outline; below that there is only the triangle. "Relative bearing" goes by the same direction.
- Base stations, aids to navigation and search and rescue aircraft are drawn separately on the map and are not in the table.
- The back and forward buttons move 10 seconds and 1 minute, Alt+← and Alt+→ 10 seconds.
- "Save picture" saves the map as it is. To add files or change the period, press "Change files / period" and choose again; after loading, "+ Charts" takes chart layers only.
- When you get the VDR recording later, choose the recording first and add the same files under "[Add other data](#adding-other-data)" to compare both on one time line.

### Basemap

By default there is no basemap: the map draws latitude and longitude lines and makes no requests. To have one, choose it under "Basemap" on the start screen or, once loaded, in "Layers" on the map. If you choose an NLSC basemap, tiles for the area are downloaded from Taiwan's National Land Surveying and Mapping Center; they cover Taiwan only. Tile addresses correspond to places, so that server can see which area you are looking at, and your IP address. The tool remembers the choice.

### Picking up next time

- Load the same recording and check the period and channel. If your lines are missing, press "Open case" and select the latest `.vdr.json`. Follow the same steps on another computer, in another browser or after clearing the browser copy. Use the time-alignment JSON when [importing an SRT](#starting-from-a-transcription-tool). It cannot open a case.
- If you stopped at a pending line, the same browser can take you back there if it kept your place. With only the saved case file, press "[Review by ear](#confirming-imported-lines)" to find pending lines from the current position.
- Chrome and Edge can remember up to 5 folders. If you see "Continue: folder name", press it and choose "Allow" if asked. Otherwise, choose the same folder again or drop it on the window. If the browser still has a local copy, the tool fills in the last incident time, time range, time zone and case name. Check them and press "Load recording" to return to the channel and time where you stopped. With another time range it starts at the incident time or at the beginning. Nothing is filled in if the folder now holds another recording. "Remove from list" drops a folder from the list and deletes no files.
- When the transcript of an earlier visit is still in this browser, the start screen says which recording it belongs to, how many lines it has, when it was last changed and which button to press next. The lines are back after loading.
- When the files have not changed, the last index is reused instead of reading everything again. The index only saves time; it does not prove that files have not been altered. Files used in playback and export are still read again and their SHA-256 checked. "Read everything again" skips the old index.
- If you chose the wrong folder or time range, save the case first, then press "Change folder / time range" at the top.
- After loading, press the case name or date at the top to check the export name, full start and end times and time zone (VDR time). "Own ship AIS" shows the name, MMSI and IMO number from the ship's own recorded messages (VDO). It stays hidden without those reports. The tool never looks up a registry or fills in details from nearby traffic. If reports disagree, only consistent fields are shown. To change the export name, save your case, press "Change folder / time range" and enter a case name.

## Playback and timeline

![The playback bar](https://newqqo.github.io/vdr-review/manual/playbar.en.png)

1. Play or pause.
2. The channel to hear.
3. Volume, enhanced sound, and hearing several channels together.
4. Playback speed.
5. Playback mode: continuous, skip silence, or stop after each stretch.
6. The time at the playback position.
7. State of the time correction; click it to correct the clock.
8. Back and forward.
9. Mark this moment.
10. Enter a time to go there.
11. The timeline: lines, gaps and events.
12. The ship's state at this moment.

- The playback bar has play/pause, buttons to skip back or forward 3 or 10 seconds, the channel, the speed (0.5×–8×) and the jump field. The speed is kept when you change channel or segment. 4× and 8× are for running quickly through the track, radar screens and curves; use 2× or slower to transcribe.
- A channel that the settings of the recording give as a microphone or as VHF has "Bridge" or "Radio" after its code, followed by the place of the microphone and the inputs; where nothing is given there is only the code.
- The menu to the right of the speed is the playback mode: "Continuous" plays on; "Skip silence" jumps over two seconds or more without sound; "Stop after each" stops when a stretch of speech ends, see "[Typing stretch by stretch](#typing-stretch-by-stretch)".
- When “Skip silence” appears above the transcript, check it to switch modes. “Next 01:00 in about 00:19” means the next minute of recording would take about 19 seconds at the current speed on the channels you are listening to. The estimate covers up to one hour of analyzed audio from the playhead, stopping at the first gap. “Remaining” means it covers the rest of the loaded period. Loading and typing pauses take extra time.
- In the jump field, enter "2026-01-01 00:10:00", or the time alone ("0010" and "001000" work too). "+1:20" means 1 minute 20 seconds from the start of the range. After the jump the cursor is in the typing box, so Space plays.
- When the progress bar has focus, the arrow keys move 1 second, PageUp/PageDown move 1 minute, and Home/End go to the start and end. Dragging with the mouse gives steps as fine as 0.1 second.
- The timeline below the progress bar: the top row shows the lines of the channels being heard (solid = ordinary lines, hollow = not listened to yet, half-filled = unclear), and hatching marks missing audio on the channel in the channel list. In the bottom row, vertical bars are digital input changes, purple triangles are telegraph and steering-mode changes, and red diamonds are alerts and other events; the blue line from top to bottom is the incident time. Hover to see which event a mark is. "Legend" at the right end explains the marks.
- Click an event mark, the blue line of the incident time or one of the times along the lower edge to go to that very moment; click anywhere else to go to that time. You can also click through the "Events" list.
- "Mark" opens a field for what happened at this moment (it may stay empty). Enter adds it to the event notes; Esc cancels.

### Sound

"Sound" in the playback bar changes only what you hear. The recording and all exports stay the same. The button shows the current state (muted, enhanced, more channels).

- The volume is kept in this computer's browser for next time. "Mute" mutes and unmutes.
- "Enhanced sound" lowers the noise that is always there (engine, ventilation, wind; by 12 dB at most) and low rumble, then brings quiet speech nearer to loud speech. An alarm that sounds without a break gets lower too: turn the setting off to listen for alarms. Noise that comes and goes cannot be removed. When speech is unclear, listen both ways before writing it down. It is processed differently from "Enhanced clip", and enhanced sound in exports is not affected by this setting.
- Under "Heard together", tick other channels to play them with the current one. Each channel can go to both ears, the left or the right; for example, with headphones, the current channel on the left and VHF on the right. The channel menu chooses one channel; tick the others here to hear several.
- The lines of the channels heard together are listed in one transcript in time order; see "[Several channels heard together](#several-channels-heard-together)". "Mark" still belongs to the channel chosen in the channel list (bold here). When you change to a channel that is already ticked, the two change places and you keep hearing the same channels.
- Channels heard together, ears and enhanced sound are not remembered: after reopening, one channel plays. The more channels are heard together, the longer a jump takes.

### Ship state

Below the playback bar are the position, heading, speed, rudder angle, telegraph and other values at the playback position. All come from what the instruments sent to the VDR.

- Only data already received at that moment is used. Position looks back 10 seconds (12.5 when it comes from the own ship's AIS); heading, speed and similar values look back 6 seconds. Beyond that, "—" is shown. Rudder angle, steering mode, telegraph and revolutions keep the last value and give its age once it is over 10 seconds old (2 minutes for the steering mode and the telegraph).
- Hover over a value for its source, receive time and age. If more than one input sends a rudder angle, all are listed, each with its source.
- Position, SOG, COG, heading and STW each come from one device, because two devices read slightly differently and a mix of them would jump back and forth. Position, SOG and COG come from the satellite receiver, or from the speed log if there is none; heading from the gyro, or else from the satellite compass, speed log or autopilot; STW from the speed log. Of two devices of the same kind, the first in the order of the input ports is used. The next device takes over only when the one in use has sent nothing for 6 seconds, until it is back. A position or speed that a device marks as estimated, entered by hand or simulated is not used while another device has a satellite fix. The hull on the map, the curves and the exports use the same values.
- A negative STW is astern. Speed logs send two sentences: `VBW` has a direction, `VHW` only an amount. `VBW` is always used where there is one, and `VHW` only after 2 minutes without it; ahead cannot be told from astern then. SOG is only an amount: when SOG, COG and heading together mean half a knot or more astern over the ground, "astern" is written after the value, but not in the exports.
- Words in brackets after the position mean that it is no satellite fix: "estimated" was worked out by the device from course and speed, "manual input" and "simulator" are what the device says of itself, and "no fix" means that the ship's own AIS reports its positioning device as not working. Once a device itself reports that it has lost its fix, the earlier position is no longer shown: the row reads "— (no fix)". When this began and ended is listed as "Position fix" in [Events](#events).
- Click "Engine telegraph" to open "All telegraph steps" near the playback position in [Conning](#conning). If there are several telegraphs or no recognizable steps, you go to that instrument's reading. A mouse click keeps the transcript line open so you can continue typing.
- In a short laptop window, the start of the ship state strip shows just the telegraph name. Click the name or scroll down within the strip to read the full order and answer.
- Telegraph orders and answers may arrive at different times. When they agree, the text is written once as "order = answer". When they differ, "earlier answer" means the VDR received that answer before the current order. "No record" means the VDR has no report for that item up to the playback position. Whether anyone gave or answered an order is still unknown. When one device has not updated for a long time, do not take another device's report as its latest state.
- "Active alerts" is worked out from the ALR, ALF, ALA, FIR and steering gear pump states each device sent. The 70 minutes before the loaded period are read too; an alert raised earlier than that and not sent again is not counted. The number in brackets is how many have not been received for over 10 minutes; they may no longer be active.

## Transcript

### Typing

- Press "Play" and the cursor is in the typing box. Type what you hear. Enter finishes a line; Shift+Enter adds a line break. Enter while choosing characters in an input method does not finish the line.
- While the box is empty, the space bar plays or pauses. It does so after a mouse click on a button as well; on a button reached with Tab it presses that button.
- A line takes its start and end from the speech you have just heard and not typed yet, not from when you began typing; waiting a few seconds to be sure that nobody says more is fine. Above the box is the time at which the next line goes in: before you type, that of the last words heard; as soon as you pause while typing, that of the piece of sound about as long as the text, which is also what Enter records. Notes in brackets do not count for the length. You can also listen to a few sentences and then type them together: speech heard in the last 60 seconds and not typed yet is considered. An answer in a low voice, too faint for the activity bands, is looked for as well. If no sound is found, the line starts at the current position. The beeps of an alarm and the sound of a buzzer, which keeps the same loudness all the time, do not count as speech; a line gets their time only when nothing else was heard. A buzzer so loud that it fills the waveform to the top, or one that goes on and off, may still be taken for speech.
- Times are best when you stop after a short stretch and type it; the playback mode "Stop after each" does that for you. Where people answer each other without a pause, as on the radio, stop at each change of speaker. You can also hear several lines and then type them in order: the tool divides the time by the length of each text and the pauses, and leaves out sound you did not type. With only a question typed, the range may at first include the answer; the two are parted once the answer is typed. If the division is wrong, drag the start and end on the waveform.
- You can also go back to hear something again and start typing before it is said: the line gets the time of the speech you had heard that comes next after the point you went back to. If that point lies inside speech that has no line yet, a line typed without playing again goes to that speech; when you mean the words after it, play until they have been said, then type. You can type several lines from memory this way: the speech heard after that point is divided by the length of each text and the pauses. If that speech had a line before you went back, the new line gets the same time; but if the text of that line is far too short for the sound (only the question was typed and the answer follows), the new line gets the words that come next after the point you went back to, and the line before ends in front of them. Gone back to the beginning of that line, the two divide the sound by the length of their texts. When you hear it again, stop and then type, the lines go to the part just heard again; once every stretch of sound in it has a line, the next one goes to what you heard after it; a line made with "+ Readback" always stays in the same part. Step back a little after a line, stop before the speech it is about, and the next line gets the part just played. With "Stop after each", a line typed after stepping back inside a part still gets the whole part.
- When you change the channel and type before hearing any new speech on it, the line takes the part just played, with the start and end of the sound on the new channel.
- To listen again while typing, press −3 or +3 in the playback bar, or Alt+←/→. The line you are typing stays open; dragging the progress bar, jumping or clicking another line finishes it first. If you delete everything halfway, no empty line is left. When you go to another program and come back, you type on in the same line.
- When something is hard to make out, press "Repeat": the time written to the left of it plays over and over while you type. Press it again to stop repeating and play on. While an activity part or a line is playing, that part or line is what repeats; after you press again it plays to its end and stops.
- While repeating, −3 makes the piece begin earlier; another channel repeats the same time on that channel; a jump elsewhere stops repeating.
- With the cursor outside any text field, just type: the cursor goes back to the typing box.
- Type the speaker and a colon at the beginning of a line, for example "Master: port ten": after Enter the speaker is Master and the text is "port ten". Only speakers on the list are recognized.
- You can also press "Speaker" above the typing box to choose who is speaking: for the line being typed, or for the line just finished if you have not started a new one; the button then reads "Last line" with the speaker. A speaker is not carried on to the next line. The cursor then returns to the typing box. To give several lines a speaker, click the speaker to the right of the time of each line ("Unassigned speaker" while it has none) and choose a name. For a name that is not in the list, type it in "+ New speaker" at the bottom of the menu and press Enter; it is used and added to the list. To remove a name, open "Speakers" below the title "Transcript" and right-click it.

### Typing stretch by stretch

With the playback mode on "Stop after each", your hands stay on the typing box:

1. Press the space bar. Playback stops when a stretch of speech ends.
2. Type, and press Enter. If several people speak in the stretch, type a line for each, with Enter after every one.
3. With the box empty, the space bar or Enter plays the next stretch. Silence in between is jumped over.

- Esc while you are typing plays the same stretch from its start; the line stays open. To go back only a little, press Alt+←.
- A pause of about one second ends a stretch. In long speech a shorter pause is enough; speech without any pause is stopped after about 20 seconds.
- Sound too faint for the activity bands is played, but playback does not stop after it.
- The level that counts as silence is half that of the activity bands, so a distant voice is not skipped. A microphone with a loud background is hardly ever silent, so less can be skipped.
- When you hear several channels together, all of them have to be silent. Parts not analyzed yet are analyzed first.
- The choice is not remembered: opening the recording again starts with "Continuous".

### Readback, overlap and unclear

Three buttons sit at the top right of the typing box; the cursor stays in the box when you press them. They act on the line being typed, or on the line just finished while the box is empty; the tooltip of the button then says which line that is. After you press one, the lines that were marked are named beside the title "Transcript".

- "+ Readback": enters the same words as another line, open for changes, and notes which line it repeats. With text in the box, that line is entered first and the same words are brought up again, so there will be two lines.
- "Overlap": this line was spoken at the same time as the one typed just before. Both get the mark "Overlap". Two lines on one channel for the same piece of sound get the same time, also when you went back to hear it again and add the second; if the one before is on another channel, or was a separate piece of sound, each keeps its own time. Press again to undo.
- "Unclear": mark a line only when you need to. Press again to undo. Write [unclear] for words you cannot hear; do not fill them in.

When an urgent order is read back before it is finished: type the order, press "+ Readback" to bring up the same words, press "Overlap", then Enter. The tool never decides by itself that speech overlaps.

### Several channels heard together

- The lines of all these channels are listed together in time order. The small label at the start of a line (for example M1 or V1) is its channel. Lines keep the number they have in their own channel, as in the review CSV.
- Channel buttons appear above the typing box; the lit one is where the next line goes. That is normally the channel chosen in the channel list. When that one has no speech left to type and another one has, it is the channel where somebody spoke. To change it, press a channel button. That channel then comes first, until you press another button or choose another channel in the list. When you type several lines after hearing one stretch, check before each line that its channel is the lit one.
- The same words are often recorded by the bridge microphones and on VHF at once; they go to the channel chosen in the channel list. When you listen to both together, choose VHF there: what is said on the radio goes to VHF, and the rest to the bridge.
- When you change the channel, the line takes its start and end from what you have just heard on that channel.
- If a line is on the wrong channel, click its label and pick the right one. The line you have just typed also gets the start and end of what was heard there, and its new time is shown beside the title. "Undo" takes it back.
- Click any line to edit it; there is no need to change the channel first.
- When there are lines on a channel you are not listening to, a button such as "Also hear V1 Radio (lines: 8)" appears above the list of lines. Press it to hear that channel and list its lines as well.
- "Time range and channels", under "Other formats" in "Export", starts with the channels being heard ticked; see [Exporting part of a recording](#exporting-part-of-a-recording). "SRT of this channel" is of the channel in the channel list; the results package has the subtitles and the WAV of each channel with lines, and the printable transcript has every channel.

### Selecting and editing

- During playback, clicking a line plays from it. While paused, a click only moves to its start, so you can edit in silence. Click the ▶ time at the start of a line to hear only that line.
- The cursor stays in the line clicked, for corrections. If you play on and pause only after hearing further speech that has no line yet, the cursor returns to the typing box: what you type then is a new line.
- Press Enter after correcting a line you typed to return to the typing box. For an imported line, Enter takes you to the next line to confirm. Shift+Enter adds a line break.
- When a line is selected, buttons such as pause/resume, "Start = playhead", "End = playhead", "+ Line above", clip, unclear and delete appear below it. A clip has 0.5 seconds more before and after the line.
- When the time of a line is wrong, click the line first, then play or move to the right place and press "Start = playhead" or "End = playhead" after "Change time", or drag its start and end in "Waveforms". If you move first and then click the line, the playback position goes back to that line. "Start = playhead": with the playback position inside the line, or only a little before it, the start changes; after the line, or much earlier, the whole line moves there and stays as long as it was. Stop just before the words begin and press it then; pressed after they have been said, it puts the line behind them. If the line before ends too early, click it, play until it has been said, and press "End = playhead". "End = playhead": nothing changes when the playback position is before the start of the line.
- When you have left out a line, select the next one, press "+ Line above" and type; its time is between the line before and this one.
- If you deleted or changed something by mistake, press "Undo" above the transcript (Ctrl+Z). When you delete a line and type it anew right there, it gets the same time as before.
- The buttons to split and to merge appear after you tick "Show advanced tools" under "Filter & view". The choice is remembered. Ticked, it also shows "Trim silence", which takes off the ends without sound; "Split by waveform" and "Split by punctuation", which make several lines at once; "Extract as a line", which moves the selected words to a line of their own at the playback position; "Merge previous" and "Merge next", which make one line of two; "+ Readback", which adds a line with the same words after this one; "+ Overlap", which adds an empty line at the same time for somebody else speaking; two fields below the line in which its start and end can be typed (minutes:seconds from the start of the period); and, under "Filter & view", "+ Blank line", which adds an empty line at the playback position.
- To split a line, put the text cursor where the text is to be cut and press "Split" (a punctuation mark right after it stays with the first part); listen, or click on the waveform where the second person begins, and press "Split" again. When the playback position is already inside the line, it is split there at once.
- Click the speaker on a line to change it. While the menu is open, press 1–9 to pick one. Click "Unclear" or "Overlap" on a line to remove the mark.
- "Filter & view" has search, the filter by mark, Compact and Follow playback. When a filter is active, a dot appears beside it, and "Showing 1 of 18" and "Clear filter" appear above the list. The search ignores upper and lower case and the width of the characters.
- With "Follow playback" on, the list scrolls to the line at the playback position. It stops when you scroll away; "Back to playback position" resumes it.
- With the advanced tools shown, each line also has its time from the start of the period, and a waveform strip lies above the typing box; click the colored band of a line to select that line, or an empty place to go there. Drag the start and end of a line in the "Waveforms" tab.
- Splitting a line keeps its subtitle source; merging keeps all sources, the readback and the overlap mark. Undo also restores the timing-review flag and the marks.

### Confirming imported lines

Lines you type yourself need no line-by-line confirmation. Imported subtitles are marked "Not listened yet". "Review by ear" and "Next to confirm" appear only when there are pending lines in the loaded period on the channels you are listening to.

1. Choose a channel and press "Review by ear". Playback starts with the selected pending line or looks for one from the current position. It stops after each line. Press "Replay line" to hear it again.
2. Edit the line or choose a speaker. Press Enter or "Confirm line" when you are ready to hear the next line. Listening, editing, choosing a speaker or adjusting the times leaves the words pending until you confirm them. After the last confirmation the cursor returns to the typing box.
3. Press "End review" to stop. Save the case with Ctrl+S before closing. If you close the tool during review and your browser keeps your place, reopening the same period returns to the pending line without playing it. Press "Review by ear" to continue.

For a silent jump, press "Next to confirm". Both buttons look for unheard lines, times to review or readback sources to confirm. They wrap around at the end. Outside "Review by ear", editing text or times can clear "Not listened yet". Start "Review by ear" first to keep editing and confirmation separate.

### Starting from a transcription tool

1. Press "Export" and open "Other formats", which lists "Transcription WAV". Check "Time range and channels". The defaults are the loaded period and the channels you are listening to. Choose "Transcription WAV (ZIP)" to skip long silences. For continuous audio choose "Audio (WAV in a ZIP)" or "Whole recording (WAV in a ZIP)".
2. After the download, press Ctrl+S or "Save case" to keep the export history for the next session. Unzip the files and keep each WAV with its time-alignment JSON.
3. Use any tool that supports SRT and is authorized for the case. Transcribe each channel separately and provide only the WAV. Request UTF-8 SRT subtitles timed from the start of that WAV. Keep the WAV name and change just the extension to `.srt`. Trimming, removing silence again or changing speed will break the timing.
4. Return to the original recording. If the browser does not restore your progress the next day, use "Open case" to open the latest case file. Choose "Import" and "Import SRT", one SRT at a time. If the transcription tool also gave a [TXT with speaker numbers](#speaker-numbers), select both files. Select the subtitles, check the channel, "Transcribed audio" and the preview times, then press "Import into M1" (M1 stands for the channel chosen). Existing lines stay in place. The tool asks before adding overlapping lines. Listen to each new line marked "Not listened yet".

**Transcription WAV** names start with `VDR-ASR_`. The tool uses sound levels to skip long quiet periods, leaves a short margin around sounds and omits recording gaps. Background noise may keep almost the entire recording. Quiet speech may be missed. The tool lists channels where it detected no sound and omits their WAVs. Check for missed speech against the original recording or a continuous WAV.

When the export is on record, matching names select the channel and audio automatically. If the subtitle file was renamed, choose the matching WAV. If the export is missing, choose its time-alignment JSON in the import dialog. For English exports the suffix `_time_alignment.json` follows the WAV file stem. A transcription WAV needs a map for each part. A start time alone cannot restore it.

**When a subtitle crosses a cut**, the line stays whole and is flagged for timing review. "Review by ear" plays the retained parts in order using the time map. You can also select the line or use "Next to confirm" to reach it.

- Press "Play 2 parts" to hear the two parts of this line retained for transcription. Playback skips ahead in the original recording between parts and stops at the end. The number on the button depends on the line. You can pause, resume or press "Restart" to hear the parts again. The button appears only when the tool can verify the time alignment.
- Press the time at the start of the line to hear the full recording, including the gap. Playing the parts leaves the text and the review flag unchanged. Check both times and adjust them if needed. If both are right, press "Confirm line" ("Confirm" outside review) and choose to keep them. Cancelling leaves the line pending.

**Some subtitles start and end at the same moment or less than 0.2 seconds apart**, too short for even one syllable. The ▶ time at the start of such a line plays 2 seconds before and after it. Once you hear the words, set the times with "Start = playhead" and "End = playhead". A line with the same start and end is also flagged for timing review until its times are set.

Some transcribers give subtitles times past the end of the WAV. Check the name and channel first. For the matching transcription WAV you can tick "Import only the … lines fully inside the WAV" and check the preview. This skips any line crossing or following the end and leaves the original SRT intact. Listen to the end separately. The [subtitle source](#case-file-json) in the case records the number of skipped lines in `omitted_past_end`.

A regular WAV also comes with a source manifest. For regular audio without a time alignment, select "Other audio" and enter the date and time of the start of the audio (second 0 of the SRT). An SRT holds text only. Notes such as [Unclear] stay in the text. Open the case file to keep marks and speakers.

"Import speaker suggestions (voiceprint)" in "Import" reads what a voice comparison tool suggests as the speaker of each line. The file is JSON: `{"method": "…", "suggestions": {"M1": {"12": {"spk": "…", "score": 0.91, "margin": 0.35, "confident": true}}}}`; the keys are the channel and the `id` of the line in the case file. A suggestion shows on its line and is taken over only when you click it.

"Clear all lines on this channel" in "Import" removes every line of the channel in the channel list, for example when subtitles went to the wrong channel. It asks first, and "Undo" brings the lines back.

### Speaker numbers

Some transcription tools tell the speakers apart and write `Guest-1`, `Guest-2`. The numbers are in the TXT, not in the SRT. Press "Import SRT" and select both files, and the lines show "M1 Speaker 1". If the subtitles are already in the case, press "Import SRT" and select the TXT alone.

| Situation | What to do | Result |
| --- | --- | --- |
| "Speaker 1" turns out to be the master | Click the number, choose "M1 Speaker 1: all 12 lines", then "Master" | All 12 lines change at once |
| One of them is somebody else | Click the speaker on that line, choose "This line only", then the name | Only this line changes. Later changes to the whole group leave it alone |
| "Speaker 4" is the master too | Choose "Master" there as well | Both become the same person |
| The whole group got the wrong name | Click the speaker on any of its lines, choose the option with "all", then the right name | Only this group changes |
| It was a mistake | Press "Undo" (Ctrl+Z) | The whole group goes back in one step |

- Until a name is chosen, a choice is for the whole group. After that it is for this line only. "Clear speaker" for the whole group brings back the number.
- A number holds for one channel and one transcription. Speaker 1 on M1 and speaker 1 on VHF need not be the same person.
- In "Handover check", lines that still show a number count as having no speaker.
- A program tells the voices apart, and it makes mistakes. Check the speaker as well when you listen to each line.
- Each line of the TXT has to look like `[00:00:03.960] Guest-1: words`. The tool compares it with the SRT by start time and words. A TXT of another transcription is not used, and the tool says so. Lines that already have a speaker are not changed. If the TXT gives a name instead of a number, that name is used.

### Saving the case

- Press "Save case" or Ctrl+S. The default file name ends in `.vdr.json`. A yellow dot means unsaved changes. If the browser allows direct writes, later saves update the same file. Otherwise each save downloads a new copy. Wait for the download to finish and keep the latest copy. If the browser blocks the save dialog, the tool offers a download. Cancelling leaves the file unchanged and starts no download.
- The case file keeps the transcript and notes. Keep the recording separately. To resume, load the original recording. If your work does not appear, press "Open case" and choose the case file. For readers use the [printable transcript](#printable-transcript). For programs or AI see [Contents of the exports](#contents-of-the-exports).
- The case file also records audio exports for importing subtitles. This alone does not show a yellow dot. To keep the record, press Ctrl+S after the download finishes.
- The browser's own copy is for recovery after a crash. It is not a saved case. When nothing was changed since the last save, the next visit says that the lines are the same as in the saved case file, and there is nothing to save; "not saved yet" means there is. Type a recording in one tab only; with two tabs open, a warning shows beside the save status. A copy this version cannot read is kept aside, not written over, and comes back in a version that can read it.
- When the case file is in a shared folder and somebody has saved into it since you opened it, "Save case" does not write over it. If nothing was changed here since the last save, the new content of the file is loaded. If both sides have something new, what was added, changed or removed in the file is shown first, and "Merge and save" saves all of it. After "Cancel", saving once more replaces the file with what is on screen. After the page was reloaded, saving goes to the case file of the last visit as well, with the same check. The browser asks once more whether the page may write into it; if this is not allowed, nothing is saved, and pressing the button again asks again.
- You can rename or move the recording folder or open it from its parent. The case file checks which audio belongs to each channel. If an older case no longer opens after a move, load the original recording with the folder name and level used when saving, open the case, check the channels and save it again.
- Older cases, browser copies and time alignments for split FURUNO recordings lack the channel mapping. When prompted, confirm that the recording and channel settings match the original export. If unsure, cancel to keep the original copy.
- If the case file was moved or renamed, saving says that it was not found. Choose it with "Open case" to merge and go on saving into it. Choosing an existing file in the save window replaces that file; it does not merge.
- "Open case": when nothing is on screen yet, the chosen file is loaded in full, including event notes and the time correction. When there is already content, the differences are listed first, and the main button is "Merge". "Only on screen" counts the lines the file does not hold. To replace everything, use "Replace current content" under "Other options". "Back to before the case was loaded" takes a load back. When the same case file is opened again, you simply go on if it holds nothing new, and its content is loaded if only the file has something new; neither asks.
- How "Merge" works: lines and event notes the file has in addition are added. What was changed or removed there and not touched here follows; what was changed or removed here is not brought back by an older copy. When both sides changed different parts of one line, for example one the words and the other the speaker, the times or a mark, the changes are combined. If both changed the words or the speaker differently, both versions are kept; where one has a name and the other still a speaker number, the name is used; if both changed the times differently, those on screen are kept and the preview lists both. Lines with the same words and times that differ only in speaker, overlap, readback or marks count as one line.
- Settings in a merge, such as the time correction and the ship dimensions: a value changed only there is taken over; if both sides changed it differently, the one on screen is kept. The preview lists either. Event notes changed on one side only are taken as they are there; if both sides changed them, they are combined event by event.
- The case file notes which content was replaced, as codes only, without the earlier words. Versions up to 1.50.0 can open such a file but drop the codes when they save it; in a later merge, a line corrected in the older version is there in both wordings, a line deleted there is back, and a mark taken off is back too. These have to be put right by hand.
- The case file is limited to 64 MiB. When handing over, both sides should use the same or a newer version of the tool. When several lines share a subtitle source, the file is saved as v5, which versions before 1.8.1 refuse to open.
- Before handing over, make a copy of the case file, press "Save case", then open it once with "Open case" to check it.
- If a readback in an older file is missing its original line, its content is kept and listed to confirm. Check it and save a new copy.

## Map and AIS

- Above the map are "Follow", "+ Charts" and "Save picture" (only ⤓ where the map is narrow); the scale bar is at the bottom left. "Layers" opens with one click and closes with the next; it turns AIS targets, aids and base stations, the latitude/longitude lines, charts and the basemap on and off, and sets the vectors and the trail. "Aids to navigation (areas)" have no names, some follow the frames of the charts, and they are off by default.
- A vector is a line from the ship to where it will be in so many minutes at its present speed and course over ground. Choose 1, 3, 6 or 12 minutes, or hide them; the default is 3 minutes and the browser remembers the choice. There is no vector without a speed or course, below 0.2 kn, or for an AIS target with no report for over 3 minutes.
- The trail shows own ship's outline over the last 10 minutes, every 10, 20 or 30 seconds. It needs own ship's dimensions.
- Dragging the map or pressing the arrow keys turns "Follow" off. "Back to own ship" turns it on again.
- The ruler under the zoom buttons is "Measure". Press it and click two points on the map: the end of the line gives the distance, in nautical miles and meters, and the true bearing from the first point to the second. The next click starts another line; press the ruler again to turn it off. It measures the points you click: a ship's symbol marks where its position was fixed, not its hull.
- "Save picture" saves the part of the map shown now as PNG, at least twice as wide and high as on the screen and always in the day colors. Ships, tracks, vectors, charts, the basemap and the line of "Measure" are saved as shown; buttons and hints are not. The legend above names only what can be seen in the picture. A white strip below gives the recording file name, the time of the playback position (display time zone), whether positions are interpolated, the source of the basemap and the tool version. It also says when the loaded period has no AIS from other vessels, when the layer of the AIS targets is off, and when the picture has dashed hulls estimated from the COG. For a larger part of the map and a sharper basemap, enlarge the map area first. When some basemap tiles are missing, the picture is saved all the same and says "Some basemap tiles did not load".
- The small dark-gray triangles are AIS targets, drawn at the last report received by the playback position; positions between reports are not guessed. A triangle points along the heading, or the COG when there is no heading, and is a dot when there is neither. A report older than 3 minutes is faded; one older than 10 minutes is not drawn. Reports from the 10 minutes before the range are used too.
- Hover over a target for its name, MMSI, report time, SOG and COG; click it to make it the other vessel. You can also choose it under "Vessel sizes and other vessel" in "[Speed & heading](#speed--heading)", which lists the 25 nearest of those that came within 3 km, ships lying alongside included; a vessel whose position was never known at the same moment as the own ship's is not listed, and has "—" once it is chosen. For "positions not continuous" see "[AIS targets](#ais-targets)". The other vessel is orange, with its name. When it is off the map, the edge of the map gives its name, distance and direction; click that to fit both ships.
- Aids to navigation, base stations and search and rescue aircraft are drawn separately. They cannot be made the other vessel and are left out of the distance between ships. A purple diamond is an aid to navigation (a buoy, a beacon and so on; dashed for a virtual aid, red when it reports being off position), a gray square is an AIS base station and a gray cross is a search and rescue aircraft. Hover for the name, type, MMSI and time of the last report. Aids and base stations are faded when the report is older than 10 minutes and not drawn after 30 minutes. Those in GateHouse files are drawn only when there is [no recording](#ais-files-without-a-recording).
- The own ship's position comes from the own-ship AIS the VDR recorded; where that covers clearly less of the range than GPS, GPS is used instead, for example at anchor, when AIS sends a position only every 3 minutes. When the range has neither, the 10 minutes before and after it are compared. When the position falls between two fixes, an "Interpolated" tag appears at the bottom left; it is only an estimate. Between two fixes more than 1 minute apart (10 seconds for GPS) the ship is not drawn. The own heading for the hull outline and the distance between ships is the nearest record within 3 seconds.
- When there is no position at this moment, a note below the map gives the time of the next one; press "Go there".
- "AIS source", under "Vessel sizes and other vessel", is "VDR first" by default: the VDR shares the clock of the recording, and GateHouse is used only for ships the VDR did not receive. The two are never merged; on the map VDR is solid and GateHouse dashed. No line is drawn to a position that suddenly jumps.
- When a GateHouse file holds the own ship, the map draws its track in one layer for each date, which "Layers" turns on and off. The line holds every position; where there are too many points they are thinned out evenly, and turning other dates off shows more of them. When the recording has no AIS of the own ship, the tool cannot tell which ship in the file she is: this track is not drawn, and the own ship is listed among the other vessels and under "AIS targets". Ignore that row.
- An AIS report that arrives again on another input or from a relay counts only once, when it first came.

## Radar and ECDIS screens

- Shows the latest image at or before the playback position. The time in bold under it is the image's own; when it is earlier than playback, the time between them stands after it. The number beside the title is the number of screen sources. Click a source's name to see only that one, then click others to compare them side by side; a second click removes one, and "All" shows them all. At the start as many are shown as have room, a radar and an ECDIS before a second of either; after that the choice changes only when you click, and a larger panel makes the images larger. The enlarge button beside the title gives the screens all the room except the transcript's.
- To include the map and conning data, choose "Layout" → "[Second window](#second-window)". To move just the radar/ECDIS panel, press "Pop out" on that panel. Drag the new window to the other monitor. Playback stays in sync. Press "Back" to return one panel or close the window to return them all.
- Click an image to enlarge it. "‹ Previous image" and "Next image ›" move playback to the image of this screen before or after the one shown, and the zoom and place stay; the button between them is play/pause. With several screens, click a name to see another one; more than three are in a menu. The screens shown in the panel do not change. Zoom with the wheel or +/−, move by dragging or with the arrow keys, and double-click or press 0 to fit the window.
- "Save picture" saves the image shown now as PNG, and the file name stands on the image for a few seconds. The picture itself is identical, dot for dot, to the one in the recording; a white strip below it gives the source, image time, VDR receive time (display time zone), recording file name and tool version.
- Press "Measure" under an enlarged image to measure between two points on it. First measure a known distance, such as from the center to a range ring, and type its length in nautical miles; the lines after it are converted to nautical miles and meters, with the angle clockwise from the top of the image. The scale does not follow the range set on the radar; the row below tells which image it was taken from. After a range change, measure a known distance again to reset it. Each source has its own scale, which is not kept after the page is closed.
- "Select frames by", under "ⓘ About", is "Image time" by default; an image without one, or with one more than 1 minute from the receive time, uses the receive time. To compare with the JRC playback program or FURUNO Live Player, choose "VDR receive time"; the time in bold is then that one. The difference between the two cannot be used directly as the recording's time correction.
- When playback has not reached a source's first image, the time of that image is shown; press "Go there". The line below an image says when it is more than 30 seconds old, when the radar is on standby and when there is no image input.
- Below an ECDIS screen are the charts in use at the time, when the recording has them. Where there is little room only their number is given; hover over it or enlarge the image for the list. For recordings of the FURUNO VR-7000, "[Data check](#data-check)" also lists when the charts changed.
- Enlarging a `.vee` screen lists the counter and delay fields in the file. They are not used to adjust the time.
- Values on the screens are what the equipment displayed. Where the file does not say whether a source is radar or ECDIS, it is given a number.

## Tool panels

In the Transcribing layout these are the tabs below the map. Press a name to open it and press it again to close it. [Inputs](#inputs), [Raw sentences](#raw-sentences) and [Data check](#data-check) are for checking the recording itself: "More" shows them and "Less" puts them away again. To see two at once, give one of them an area of its own; see "[Layout](#layout)".

### Waveforms

Sound activity on each channel. Click a channel to switch to it; click the waveform to go to that time. A click on an activity part above plays only that part and stops; click it again to hear it from the start, or press the space bar to go on from where it stopped. To hear it over and over, press "Repeat" above the typing box. Choosing a line shows only the few seconds around it, and "Range" then says "This line"; choose a length to see more. Drag the start or end mark of that line to change its time; a click beside a mark changes nothing and only goes there. Gray has not been analyzed yet and hatching is missing audio; neither means silence. The height only helps you find places to listen. It does not show loudness, who is speaking, or that someone is certainly speaking.

### Events

![The "Events" tab](https://newqqo.github.io/vdr-review/manual/events.en.png)

- Lists transcript lines, telegraph and steering, alerts, the VDR event log, doors, messages, [digital inputs](#inputs) and notes in time order. Click a time to go there; for a transcript line this also switches to its channel. You can filter by type and export a CSV; the browser remembers the types you turned off. 500 rows per page. The "Type" column is left out where the area is not wide enough.
- To hear what was said before a telegraph order or an alarm, click “▶ −10 s” beside its time. Playback starts 10 seconds before the event or at the start of the loaded period if there is less audio before it. This ends any repeat and switches to Continuous at the current speed. The same button is available in “By alarm”.
- The search looks at the item, content and change in the table and ignores case and character width. It matches variant Chinese spellings of the word for engine telegraph and keeps the original wording. Words separated by spaces must all be present, as in "telegraph half". The numbers beside the types count the matching rows, and the exported CSV holds only what is listed.
- "Copy table" puts the events listed now, including those on other pages, on the clipboard. Pasted into Word or Excel they are a table: time, item and content, then the heading, course, speed, rudder and telegraph at that time, or the revolutions where a recording has no telegraph. The values are those of the ship-state row under the player: the last ones received by then. An item with no value in any row gets no column. For more than 2,000 rows, filter first or use the CSV. Under "By alarm" it copies the alarm table.
- "Position fix" rows tell when each positioning device lost or regained its satellite fix, and when it changed to an estimated, manual or simulated position. They belong to the type "Alerts". They come from what the device itself sends (GGA, GNS, RMC and the ship's own AIS, VDO); a change between an ordinary and a differential fix is not listed. A device that stops sending has no state to list; see the periods recorded per source in [Data check](#data-check).
- Telegraph and steering mode rows are changes of state. The first order and the first answer received from each telegraph are listed too, as "First received": from a telegraph that sends only when operated, that is an operation; from one that repeats its state all the time, it is only the position at the start of the loaded period. When control passes to another place, the place is given after the position. Alerts (ALR, ALF, ALA, FIR, WAT) and doors (DOR) are listed when their state changes, and when first seen if already active; another priority of an alert is a change too. An ALR with another text under the same number is another alarm; when only the new text keeps coming, the former one is over, without a row. A reading in the text makes no other alarm: a number with a decimal point or a unit, or one with more than 12 different values. When an alarm is received again after more than 10 minutes, and it had been sent again and again before or comes back unchanged, a row says since when it was not received; time in which the whole recording has no data does not count. A state found changed within a minute after such a time is marked "or earlier". A section message about fire, water level or doors gives the count of active points, and a count of 0 is not active. Alert lists (ALC) are listed when their contents change. General events (EVE) and text messages (TXT) are listed as sent. Repeats within 60 seconds are merged into one row, unless the same item (for AIS the same MMSI) changed in between, and so are those one source sends again at a fixed interval, with the interval and the count (one row for each message when it repeats several in turn). AIS safety messages (types 12 and 14) are listed with the sender's MMSI and the text, and with the addressee when there is one. If an event sentence carries an item number and name (such as `001_…`), they are listed too.
- After a change of the telegraph, "for 40 s" is how long the position stayed: until the same lever is next moved, or to the end of the period for the last one. Where the answer stands at the step ordered at that time, only the row of the order says it. "between 10:20:30 and 10:20:40" means that the change was made between these two reports: on some ships the telegraph is recorded only about every 10 seconds, and the lever may have been moved at any time in between. The time of the row is when the new position was received.
- Alerts, doors, position fixes and telegraph positions that stood before the period began come first, at the time of its start, as "already so when the window starts"; where the recording shows since when, that is given too. What had been sent again and again and then not for over 10 minutes is left out. The alerts of a FURUNO recorder itself are single messages and are not listed this way.
- Alert sentences (ALF) and alert lists (ALC) are shown with their alert numbers; the number after the slash is the instance, which tells two alerts of the same name apart. The list carries numbers only; the name in brackets is added by the tool: the title from the same device's alert sentence where there is one, otherwise, for the numbers every maker shares (IEC 62923-2, 3002 to 3123), the standard meaning and priority. Several of the same alert share one name.
- A maker's own numbers have no common meaning; look them up in the alert table of that equipment's manual. They are 10000 or higher, or follow the maker's three letters (such as `FEC` for FURUNO). For the VDR's own alerts, see [Codes on the VDR's panel](#codes-on-the-vdrs-panel) for the Danelec DM100–DM500, Sperry VoyageMaster II–IV, FURUNO VR-3000 and VR-7000, Highlander HLD-B2/S2 and JRC JCY-1800/1850, and section 6.3 of the instruction manual 7ZPNA4384K for the JRC JCY-1900.
- The numbers in ALR and ALA are set by each device or ship. Where the sentence has no text, see that equipment's manual or the ship's alarm list.
- Times are when the VDR received them. The event logs of JRC recorders also give the original code.
- The event log of the JCY-1800/1850 lists when inputs, radar pictures and the external power were lost and restored, microphone self-tests, starts and stops, and the error codes of the operation panel with their meaning. An input is recorded as lost about 15 seconds after its last sentence. "Panel code" is the time when somebody pressed ALARM ACK (inferred), not when the alarm sounded.
- "By alarm" gives each ALR, ALF, ALA, FIR and steering gear pump alarm one row, with its latest priority: how often it came up, how often it was acknowledged ("Ack."), the first and last time, the total time and the longest time unacknowledged ("Longest unack."). Click a column name to sort, a time to go there, or the count to go back to "By time" with only that alarm listed. The CSV holds the table as listed.
- Alarms with a red line on the left are active at the playback position; tick "Active now" to list only those. Gray ones have not been received for over 10 minutes, so they are perhaps no longer active. Clicking "Active alerts" under the player opens this list.
- "≤" means that the alarm was active before the period began, or already active when first received within a minute of the first data: it may have begun earlier, and its time counts from then on. One first received later is taken as raised then. One that had not cleared by the end counts until the end of the loaded period. One that had been sent again and again and then not for over 10 minutes counts until it was last received, and coming again it counts once more; if that was before the period, it is listed only under "Active now". An alert also counts as received when it is in the alert list (ALC) of the same device.
- "Longest unack." is the longest wait for an acknowledgment; an alarm can ask for one several times. One that cleared without being acknowledged counts until it cleared, also when the acknowledgment comes with the clearing. For an alarm already acknowledged when first received the wait is not known, shown as "—".

### Conning

![The "Conning" layout: conning data on the left, the curves below](https://newqqo.github.io/vdr-review/manual/conning.en.png)

- Rudder angle, rudder order, telegraph, revolutions, wind, speed log, depth and other values at the playback position, with pictures. The ship shows the relative wind and the transverse speed of bow and stern (port red, starboard green); the wind arrow points where the wind blows to, and the transverse arrow where the ship moves. On the rudder bar, ▼ is the order. On the telegraph, the filled step is the answer and ◀ is the order.
- What the recording does not contain is not listed. A value with no update for over 10 seconds (2 minutes for the telegraph and steering mode) says so and is faint. When the instrument itself says that it has no valid value, it reads "—" from that moment on (heading, course and speeds are kept for up to 6 seconds), its curve breaks and its cells in the values CSV are empty.
- The steering mode reads "Override (manual)" when the autopilot's sentence (HTD) says that the override is in use: the ship is then steered by hand, and the selected mode has no effect.
- When two or more devices send a heading, each one that the [ship state](#ship-state) does not use has a row of its own, such as "VDTHS heading", so you can see how far they differ.
- When two instruments send the same thing (rudder angle, rudder order, steering mode, rate of turn, wind or depth, or a telegraph, thruster, engine speed or propulsion order with the same number), each has a row with its source. Every source of a rudder order has its own ▼ on the rudder bar; the wind on the ship is that of the first source. A set heading from magnetic north is followed by "M".
- Some telegraphs send the levers of several places in turn, for example the bridge and the engine control room. Each place has its own row, and its own curve, places under "Find" and column in the values CSV.
- Some ships send the engine speed in sensor sentences (XDR). Each identifier has its own row, such as "Rotational speed (TT01)". The equipment chooses the identifiers, and they do not say which is the order and which the actual speed. If the vendor's layout in a Danelec `.vee` names it, the name follows the identifier, as in "Rotational speed (TT01, maker’s name “RESPONSE”)". Someone typed that name in, and it can be the wrong way round.
- When a sentence holds exactly two speeds, the tool works it out from the values: the one that moves first and then stays put is the order, and the one that follows and varies is the actual speed. Where this is clear, the name ends with "inferred order" or "inferred actual", and the curves draw the order as a dashed line. This is inferred, not stated by the equipment; the ship's documents for the engine remote control system can confirm it. At a constant speed, or with too few changes, nothing is added; look at the curves yourself.
- "Invalid (1639)" is an over-range value from the equipment, not a speed. It ends the speed before it: until the next valid value the curve has a gap and the cells of the values CSV are empty. The side of a thruster follows the sign, negative for port and positive for starboard, as in the maker's player. A bare number with + or − means that the sentence does not say whether it is speed or pitch.
- "Not read: …" means that the tool found nothing it can decode in this period. The ship may still have recorded it: see which sentences arrived under "[Data check](#data-check)", or check with the vendor's player.
- "Propulsion demand" comes from the `PRC` sentences: the lever position, the ordered speed or the ordered pitch. On some ships the telegraph was not recorded and the engine orders are only here.
- "Find" goes to a chosen move: any astern, each telegraph step (such as Full astern), astern and stop among the propulsion demands, rudder angles of 30° or more (where the rudder never went that far, the largest angle it reached, in steps of 5° and no less than 10°), and a shaft reversed or a pitch astern (against the way that shaft turns for ahead, or a pitch of −10% or beyond; where the recording has the state of an ahead and astern clutch, astern). Which way is ahead is taken from the way the shaft mostly turned while the telegraph or the propulsion demands ordered ahead or astern; without either, it is the way it turned longest. A propulsion demand that reaches −10 (rpm or %) counts as astern and one within ±5 as stop; some equipment still sends a revolution or two when stopped. A ship with neither a telegraph nor propulsion demands, but with an engine speed inferred to be the order, gets "Ordered astern (inferred)" and "Ordered stop (inferred)" instead. Each place gives its time (to the millisecond: typed into the jump field, it shows the same report), the seconds between order and answer or the largest angle, and how long it lasted; where a value is recorded only every 10 seconds or so, the two reports between which it began are given; if astern went on to a higher step, that step and its time are given too. The number after a choice is how many places were found in the loaded period; a step or an angle that was already there when the period began counts as one. ◀ ▶ go to the previous and next one.
- Under "Find", choose "All telegraph steps" to see the orders and answers for each step in time order. To see when each report arrived separately, search for "telegraph" in [Events](#events).
- In the “Find” list, click the time to go there or “▶ −10 s” beside it to play continuously from 10 seconds before the move.
- Some equipment sends the telegraph order and its answer in turns, about 1 second apart, so an answer can be listed before its order. A difference of about 1 second does not tell which came first.
- Two telegraphs given the same order within half a minute are one place. When the orders differ, or only one of them was answered, each is listed by name.
- "Sudden loss of speed" lists the 5 places where the ship lost most speed within 20 seconds, in time order, for example "7.9 → 4.6 kn in 9 s". A collision, a contact or a grounding is often among them, but so is a crash stop: listen and look at the screens before you decide. A contact at low speed takes off less and may not be among the 5; losses under 0.2 knots, and those of a ship making less than 0.5 knots, are not listed. Without speed over ground, speed through the water is used. "Find sudden loss of speed" above the curves of "Speed & heading" leads here too.
- "Many orders and much talk" picks up to 10 periods of 5 minutes with the most telegraph changes and rudder movements of 10° or more. Rudder movements made by the autopilot are not counted. Those with the most movements come first, and much sound moves a period further up. Without a telegraph, propulsion demands or the inferred ordered speed are counted instead. Entering and leaving port often looks the same, so listen before you judge.
- "Custom condition…" finds a number of your own, such as "Depth 15 or less" or "Rudder angle 20 or more, either side". It offers the speeds and the values drawn under "[Speed & heading](#speed--heading)". Each place gives its start, the highest or lowest value and how long it lasted. A value that wavers around the limit is one place unless it stays away for more than 30 seconds or goes over to the other side in between, for example from port to starboard rudder. Orders are left out where the actual value was recorded. The first number is near the highest value in the recording (the lowest for depth), and always 20 for the rudder angle and the rate of turn; once you change it, it is remembered and ready for the next recording.
- If the display settings in a Danelec `.vee` explain the steering gear pumps, each pump's running state, port and starboard orders and alarms are listed.
- Some Danelec recordings have no standard rudder sentence. The rudder angle is then converted with the display settings in the recording; "[Data check](#data-check)" shows the scale used. Words in brackets beside the rudder order (such as an order from the autopilot only) come from those settings; orders given by hand are then not in this row.

### AIS targets

"Now" lists the vessels heard over AIS at the playback position, updated every second, the one with the nearest hull first. Click a column name to sort, again to reverse. Click a row to make that vessel the other vessel (orange line on the left).

"Closest in the period" has one row per vessel: the time when it was closest to own ship in this period, and at that moment the distance between the hulls (meters) and between the antennas (nautical miles), the true bearing, and the speed and course it had last reported by then. The closest comes first. Click a row to make it the other vessel and go to that moment. A long period with many vessels takes a while: until it is worked out, "Vessels: 85/200" stands above the table, which is not complete yet.

- Each vessel is taken from the last position it sent (not one that suddenly jumps). It is left out after 10 minutes without a new one and gray after 3 minutes. "Age" is how long before the playback position that report came.
- Antenna distance (nautical miles) and true bearing are measured from own position to the other vessel's position. Both are first moved forward to the playback time at their own speed and course; a vessel that sent no speed or course stays where it reported.
- "Relative bearing" tells on which side of own ship the vessel is, for example "stbd bow 45°" or "ahead, port 7°"; the angle counts from the bow towards that side, 0° ahead and 180° astern. Without a heading of own ship at that moment it is "—".
- CPA and TCPA assume that both vessels keep their present speed and course. TCPA is minutes:seconds; a minus sign means the closest point is already past. "—" means that the speed or course of either vessel is missing; one that makes less than 0.5 kn and reports no course counts as stopped.
- A red row has a CPA within the limit and a TCPA still to come within the limit. The limits start at 0.5 nautical miles and 12 minutes; they can be changed and are kept in this computer's browser.
- "Antenna distance" (nautical miles) is between the two AIS antennas, not between the hulls; for the hulls see "Hull distance" (meters). The values are calculated by this tool and may differ from the CPA the ship's radar or ECDIS showed at the time.
- "Hull distance" is estimated from the antenna position, length, beam and heading of both ships as sent over AIS, for vessels whose antenna is within 1 nautical mile. For a ship that sends no heading the COG is used at 5 knots or more, and the figure says "est. from COG"; below that the hull often points another way than the course, and no distance is worked out. "—" means that a size is missing, or that the position or heading of either ship at that moment is not known; in "Closest in the period" it also means that the hulls could have been closer while a heading was missing. The antenna distance is then used for sorting. Positions and sizes have errors: 0 does not prove contact. The size of own ship can be corrected under "Vessel sizes and other vessel".
- The hull distance is worked out in one way in "Now", in "Closest in the period" and under "[Speed & heading](#speed--heading)", and is the same there at the same moment. The other vessel is taken to be between its positions before and after that moment, not moved forward from the last one like the antenna distance in "Now". For a vessel that lay still in the whole period (under 0.5 knots, positions scattered by less than 20 meters), the middle of all its positions is used.
- "Closest in the period" moves both vessels to the same moment before measuring. Between two positions more than 1 minute apart nothing is assumed (except for a vessel that hardly moved and reported less than 0.5 knots); only the moment a position arrived counts, for the own ship too. Where the closest moment lies beside such a time, its length stands after the time, for example "reports 180 s apart": the ships may have been closer in it. Between two reports the other vessel's heading turns the shorter way; where they are more than 90° apart, that of the nearer report is used.
- "still closing" after the time: positions of both ships are known only until then, they were still coming nearer, and they may have been closer later. "already opening": positions of both ships are known only from then on, they were already moving apart, and they may have been closer before. Neither is written when they closed or opened at less than 0.5 knots.
- "Closest in the period" leaves out the time when both vessels are stopped (both under 0.5 knots) and positions of either ship that suddenly jump (so do the distance between ships and the list of other vessels; the targets on the map are drawn as received). Tugs and pilot boats that come alongside are near the top; the ship type tells them apart.
- The positions of one MMSI are first sorted into tracks that one ship can have made: at no more than 60 knots, or the higher speed it reports itself. Three or more positions that fit together are a track; one or two that fit neither the position before nor the one after, while those two fit each other, are left out. Of several tracks the closest one counts; for the own ship, only the one with the most positions. Positions that are wrong for more than a minute on end may not be told apart and still count.
- "Positions not continuous" after a name means that the closest distance can be read in two ways: it is not on the track with the most positions, or a position that was left out was closer. Two ships may be using one MMSI, or positions may be wrong; check the raw sentences at that moment. Hover over the row for the number of tracks, and for the distance and time of the position left out.
- Ship type, call sign, destination and IMO number are what the other vessel entered itself and may be out of date or wrong. Only a destination received before the playback position is shown.

### Speed & heading

- At the top are own ship's SOG, STW and heading and, when another vessel is chosen, the distance between the ships; while own ship goes astern over the ground at half a knot or more, a thick dark bar runs along the foot and the readout says "astern" (SOG is only an amount, so the curve alone does not show it); vertical dashed lines are event notes, the blue line is the incident time. Below are rudder angle and order, telegraph, engine or shaft speed, propeller pitch, thrusters, rate of turn and depth. Hover to read the values at that second; click to go there.
- In a long period, the choice at the top left shows "5 min either side" or "1 min either side" of the position, to compare when an order was given, when the engine speed changed and when the ship answered; "Whole period" goes back to all of it. The scales of speed, heading and distance fit the part that is shown.
- A solid line is the actual value or the answer, a dashed line the order. A propulsion demand lies over the speed or pitch it orders. When both engine and shaft speed were recorded, the sentence does not say which one it means, so it has a lane of its own. A ship with neither shows the lever position.
- Each thruster has a lane with the quantity that changes (pitch, speed or a bare number), starboard above and port below. Azimuth thrusters, the speed of a thruster that also reports a pitch, and values without a quantity keep the + and − of the equipment, which do not mean port or starboard. A thruster that did nothing in the range is not drawn.
- If there is a transcript and at least one curve such as rudder or telegraph, the top row marks when each line was spoken and its words, so you can compare when an order was heard, when the rudder moved and when the ship began to turn.
- A line breaks where there is no new data; values in between are not guessed. A telegraph line with no update for 2 minutes turns faint. Depths are drawn apart by the echo sounder's reference; some echo sounders send 0 when they lose the bottom.
- Where neighboring reports can be told apart on the screen, each has a dot: the dots were recorded, the line between them was not. Values that come only every 5 seconds or more have the interval after their title, for example "(about every 10 s)"; what came first, the order or the change of the engine speed, can be told no more closely than that.
- The distance between ships is an estimate from hull models. Under "Vessel sizes and other vessel", A/B/C/D of both ships (the distances from the AIS antenna to bow, stern, port and starboard, in meters) come from AIS; if they are missing or wrong, correct them and press "Recalculate". If one of the four is missing, or A and C are both 0 (the place of the antenna is not known), no hull is drawn and no distance worked out; enter 0 where it really is 0. If the other vessel sends no heading, her COG is used at 5 knots or more: the distance then says "estimated from COG", and the curve and the hull on the map are dashed. Below 5 knots no distance is worked out. For another ship lying still the middle position of the whole range is used ("Other vessel moored" is ticked for you and can be changed), otherwise its AIS track is interpolated, but not between positions too far apart, as in "Closest in the period"; the tooltip of "Hull distance" at the top says which. The curve breaks where the position or heading of either ship is not known; where the hulls could have been closer without a heading, "Model closest" gives the distance between the antennas instead. The hull distance under "[AIS targets](#ais-targets)" is worked out in the same way, but it does not follow "Other vessel moored" and the size of the other vessel when you change them here, and "Closest in the period" leaves out the time when both vessels are stopped. Where the distance stays at 0, the first such moment is listed.
- "Save picture" saves the part of the curves shown now as PNG, at least twice as wide and high as on the screen. The legend is above, and a white strip below gives the recording file name, the start and end (display time zone) and the tool version.
- "Values CSV" saves the values of the whole period, not only the range shown, with position, COG and wind, as a table; see "[Values CSV](#values-csv)".
- Event notes are edited here; for the format see [Time correction](#time-correction). Notes dated outside the loaded period stay in the box but are not listed as events; their line numbers are shown below it.

### Inputs

The tab is under "More". The inputs recorded by FURUNO, HLD-B and Danelec `.vee`, and in recordings of any make the switches that are named in the sentence itself: the value or state at the playback position, and every on/off change in the range. Danelec has contacts only. Names and scales come from the settings in the recording; an input without a scale shows only its raw value. Angles are marked only + or −, because the sign was set on board and plus is not always starboard.

- Inputs that changed in the range come first. Click a number under "Changes" to list only the changes of that input below, and "All" to go back.
- Contacts that change very often, such as the port and starboard orders to a steering gear pump, are not listed under "[Events](#events)". The panel says how many there are and how often they changed; click the number to see them. The limit is 20 changes or more in the loaded period, less than 3 minutes apart on average.
- A contact found changed more than a minute after its last report is marked "or earlier" after the state.
- The names and state texts of Danelec contacts were typed in by whoever set up the playback layout, and they can be wired wrongly or the wrong way round. A fault contact that reads "Activated" throughout, for example, more likely has its texts swapped than a real fault; compare it with other data. Contacts with the same name are followed by their group and number, such as "[1F-5]". Once a contact stops reporting, its state shows "—".
- Where the settings of a FURUNO recorder give several contacts the same name, each is followed by its number, such as "(Digital input 10)".
- Some equipment writes the name of each switch into the sentence, such as the lamps of a navigation light panel, the control positions of an engine remote control, or the modes and alarms of a bridge navigational watch alarm system (BNWAS). They are listed under that name, after the name of the input in the settings or, without one, the code of the sentence. The state is the number in the sentence; the recording does not say which number means on. Compare it with something known, such as the sidelights during a passage at night. Telegraph steps sent this way are under "[Conning](#conning)" and are not repeated here.

If the recording has no rudder, order or speed sentences, "Conning" and the curves use the matching input here and name it.

### Raw sentences

The tab is under "More". Each source's latest sentence at or before the playback position, exactly as the VDR received it, checksum included, without corrections. Click ▸ for the 10 sentences before and 5 after; click a time to go there. The filter ignores case and matches anywhere in the sentence.

"⤓ CSV" saves all sentences of the period that pass the filter, not only the rows shown, to a file; see "[Raw sentences CSV](#raw-sentences-csv)".

### Data check

The tab is under "More". The first line is about the recording of the selected channel: its files, gaps, overlaps and unreadable files, and the channels not recorded at all in the loaded period. A gap is not evidence of silence.

The chart below it, "Recorded periods by source", has one row for each channel, position, speed over ground and through the water, heading, rudder angle, engine or shaft speed, rate of turn, depth, wind, AIS and each radar or ECDIS screen. Colored means data, white means no data, and the share with data is on the right. A source that the recording has but that gave nothing in the loaded period is listed with 0.0%; for instruments and screens, only data within 70 minutes of the period counts. A source with no data at all is not listed.

- The red line is the playback position. Click a gap button to jump to its start. Each row has buttons for up to 40 of the longest gaps. Click elsewhere on the bar to go to the time you clicked.
- Two reports are a gap apart only when they are much further apart than usual for that source (more than 3 times, and over 10 seconds), so a slow instrument does not look broken. For sound, the actual missing parts of the files are shown.
- White means only that the VDR received no data, not that the equipment did nothing. Signals sent only when they change, such as the telegraph, are not listed.

Below the chart is what this recording contains and what was read: the sentence types and counts of each input, screens, settings, versions, files not read, and "VDR time − UTC in the sentence". A difference over 2 seconds, a clock step or a GPS week rollover gives a warning. JCY-1900 data checks, and the serial and network inputs, diagnostics, display settings and integrity warnings of a `.vee`, are listed here too. Input settings describe how the recorder was configured; confirm the actual wiring by listening.

"Shore station time" lists the difference between VDR time and the UTC that each AIS base station broadcasts; see "[Time correction](#time-correction)" for its use.

When the ship has two or more positioning devices, "Position comparison" lists how far the others are from the one in use; click the time to go to the greatest difference. Antennas stand in different places, so a difference of a few meters to a few tens of meters is normal; look into it when the difference suddenly grows. The map draws only the device in use.

Recordings of the FURUNO VR-7000 have "Charts in use": when each ECDIS changed to which charts within the loaded period, with their edition and update; click a time to go there. The first row gives the charts in use as the period begins; if the VDR had received them before it, the row has the date and time only and cannot be clicked. An ECDIS whose screen was not recorded is listed too. The model of an ECDIS comes from the settings of the VDR, and the one below its screen from the screen picture itself, so they can differ. The times are when the VDR received the report.

### Where the values come from

Instrument values are read with the public IEC 61162-1 (NMEA 0183) field definitions and are what the instruments sent to the VDR. The tool converts only two kinds of value, both with the scale stored in the recording: the rudder order and, on some ships, the rudder angle in `.vee` files, and the analog inputs of FURUNO and HLD-B.

## Time correction

The VDR clock may be wrong. Press "VDR time" beside the clock in the playback bar to open "Recording time calibration". After a correction this button reads "Corrected" with the number of seconds.

1. Find an event you can hear in the recording that also has an independent time, such as the same radio call in a VTS recording.
2. Fill in "Corrected time = filename time + … s" and the basis, then press "Apply". It can be up to 3,600 seconds either way and needs a basis; "Clear" removes the correction.
3. Compare the recording UTC with the corrected UTC. The panel also lists the GPS reference and the shore reference; neither is applied automatically.

- When the two references are far apart, go by the shore station. GPS sentences can already be several seconds late on board, and correcting by them would make the time wrong; a warning says so.
- "GPS reference" is VDR time minus the UTC in the ship's own GPS sentences. It includes the output and transmission delay of the equipment.
- "Shore reference" is VDR time minus the UTC broadcast by an AIS base station. This time comes from outside the ship, so it shows whether the VDR clock is right. A station reports whole seconds: a difference of up to about 1 second counts as agreement.
- Both references say how far the VDR time is ahead of UTC, so the correction has the opposite sign: for a reference of +3.2 seconds enter −3.2.
- Only a station with "UTC direct" is used as the shore reference. The time of a station marked "Not direct, not a reference" can be a day out. Too far from the coast to receive a station, the line is absent.
- A correction changes only the displayed time and the alignment, never the audio samples.
- Only the transcript and `@` notes move with the correction. Instrument events and outside observations keep their own times.
- "Mark" writes the full time with `@` and keeps the recording position. For an outside observation, type `YYYY-MM-DDThh:mm:ss.sss+08:00`, without `@`. The date may also be written as `2026/1/2`. Write a span of time as `10:05-10:20 pilot on board`; it is listed at its start. If you enter only hours, minutes and seconds, the tool looks for the single matching date in the range; if several are possible, add the date.
- When the range is longer than a day and a time falls on two dates, enter the date as well, for a jump and for the start and end of an export.

## Handover and export

### Handover check

"Handover check" in "Export" checks transcript lines only for the loaded period and channels. It lists how many lines need confirmation, have no text or have no speaker (a speaker number counts as none), and which event notes have no clear date or time. Lines marked unclear may have no text. This mark alone does not add a line to the pending count. A line still counts if its timing or readback source needs confirmation. When you cannot tell who is speaking, choose "Unknown" as the speaker.

**The case file and review CSV in the ZIP keep the entire transcript.** If any lines fall outside the period or belong to unloaded channels, or if event notes fall outside the period or have unclear times, "Export investigation results (ZIP)" opens the handover check first. Review what the ZIP includes, then press "Export investigation results (ZIP)" in the dialog to continue or "Close" to cancel. The check says "Ready to hand over" only when no scope warnings or open items remain.

What stands under "For reference" does not keep you from handing over: the period, the recording time calibration, and a table that lists for each channel the lines in the period, those to confirm, the unclear ones, the gaps (less than 0.1 seconds at either end of the recording is not counted), the sound not read yet and the read errors. A sound file is read when it is played or its waveform is drawn. One that has not been read does not affect the transcript; only its gaps and read errors are not known yet.

"Printable transcript" and "Export investigation results (ZIP)" in the dialog produce the same files as the corresponding buttons in "Export".

### Printable transcript

This is the file for a reader: one HTML page that opens in a browser, offline and without this tool. For paper or a PDF, press Ctrl+P in the browser and choose the printer or "Save as PDF". The page is laid out for A4 portrait and can be read in black and white. It has, in this order:

1. The title with the "Case name" entered before loading or, without one, the ship's name, or "VDR" when the recording does not have it. Below it are the period with the time zone, then the incident time if one was entered before loading, the number of lines, and from when to when they run. With no line in the period no file is made, and the page says "No transcript in this period yet".
2. The transcript: one row for each line in order of time, with its number, start and end (to the second), channel, speaker, text and remarks. The numbers run through the whole sheet, and "Readback of #3" in the remarks uses them; on the screen each channel has numbers of its own.
3. The event notes with their times. Without notes this part is left out.
4. "Data and checks": the recording ID, the period in UTC, the time correction and its basis, the figures of the handover check and the version of the tool. The copy in the results package also has the SHA-256 of each WAV.

### What each export covers

"Export" below the transcript starts with "Printable transcript" for your manager, "Copy for Word/Excel" for a report of your own, and "Export investigation results (ZIP)" for whoever takes over. Before you hand it over, "[Handover check](#handover-check)" shows what the package includes and what is still open. Open "Other formats" for the table and subtitles. In "Time range and channels", choose what to include in an audio file, a table copy or a video. When a file is ready, its name stands at the top of the panel. Events, values, raw sentences and screens are exported from their own panels.

| Output | What it covers |
| --- | --- |
| Printable transcript | Lines of all loaded channels that overlap the range, in time order; lines that cross a boundary keep their full text and times. See [Printable transcript](#printable-transcript) |
| Copy for Word/Excel | The lines of all channels in the loaded range in time order, as three columns: time, recorded speech, remarks. Nothing is saved; paste it into Word or Excel |
| Export investigation results (ZIP) | The case file and review CSV for the entire case, WAV and SRT for the loaded period and channels, and the full event sequence. See [Contents of the exports](#contents-of-the-exports) |
| Table (CSV) | The review table of all channels; see [Review CSV](#review-csv) |
| SRT of this channel | The lines in the whole loaded period on the channel in the channel list; for part of it, the subtitles come with "Audio (WAV in a ZIP)" |
| Audio (WAV in a ZIP) | The chosen range on the channels ticked; see [Exporting part of a recording](#exporting-part-of-a-recording) |
| Copy this part for Word/Excel | The lines in the chosen range on the channels ticked, with the same columns as "Copy for Word/Excel" |
| Video (MP4) | Screens and ship's state of the chosen range, with the transcript and sound of the channels ticked; see [Making a video](#making-a-video) |
| Whole recording (WAV in a ZIP) | The channels ticked from the start of the recording to its end, whatever the range |
| Transcription WAV (ZIP) | Skips long silences separately for each channel ticked. Keep the JSON to [restore subtitle timing](#starting-from-a-transcription-tool) |
| "Copy table" in Events | The events listed now, each with the ship's state at that time. Nothing is saved; paste it into Word or Excel. See [Events](#events) |
| Event CSV from the screen | All events that match the current type filter and search, including those on other pages; under "By alarm", the alarm table as listed |
| Values CSV | Position, speed, course, rudder, telegraph, revolutions and more over the loaded range, one row every 1–60 seconds |
| Raw sentences CSV | Every sentence in the loaded range that passes the filter of "Raw sentences" |
| Saved radar / ECDIS picture | The image shown now, as PNG |
| Saved picture of the curves | The part shown now, as PNG |
| Saved picture of the map | The part shown now, as PNG |

"Copy" puts the whole table on the clipboard with one click; nothing has to be selected first. Pasted into Word or Excel it is a table.

**Screen filters do not hide data you hand over.** The results contain the transcript of all channels, notes, coordinates and source information. Before handing them over, confirm that the recipient is entitled to receive them. Keep the original VDR data separately, read-only.

### Exporting part of a recording

For example ten minutes of two microphones and one VHF:

1. Press "Export", open "Other formats" and fill in the times under "Time range and channels": press "Now" beside the start when playback is at the beginning, and "Now" beside the end when it is at the end, or type the times; the time of day alone is enough.
2. Tick the channels. Those being heard are ticked at first, and again whenever you listen to other channels.
3. Choose "Audio (WAV in a ZIP)", "Transcription WAV (ZIP)", "Copy this part for Word/Excel" or "Video (MP4)".

![Choosing the range and exporting](https://newqqo.github.io/vdr-review/manual/clip.en.png)

- In "Audio (WAV in a ZIP)" each channel has its own WAV, time alignment and source manifest; a channel with lines in the range also has subtitles (SRT) of the same name, with times from the beginning of the WAV. "Whole recording (WAV in a ZIP)" and the clip of a single line have subtitles too. If one of the channels has no recording in the range, the export stops and names it.
- The transcript has the lines that overlap the range; no line is cut, while the audio and the video keep to the range. In the subtitles, a line of which some lies outside the range ends with [Across boundary]. To compare them word by word, start before the first line and end after the last one.
- "Whole recording (WAV in a ZIP)" ignores the range and exports the channels ticked from beginning to end.

### Making a video

1. Choose the radar and ECDIS screens to show. To mark the other vessel on the plot, choose it under "Other vessel" first.
2. Choose the range and tick the channels as in [Exporting part of a recording](#exporting-part-of-a-recording).
3. Press "Video (MP4)". It can be 10 minutes at most; "Cancel export" stops it. The file name has the channels ticked.

With several channels ticked, their sound is mixed in the video, and a short answer can be drowned by another channel. To hear one line clearly, make the video again with only that channel, or export "Audio (WAV)", which has one file for each channel.

![The finished video](https://newqqo.github.io/vdr-review/manual/video.en.png)

| In the video | What it shows |
| --- | --- |
| Clock | The corrected time, updated every second |
| Radar / ECDIS | The screens in view, with the time of capture below each |
| AIS plot | Only without a screen, with a single screen, or where the screens leave a place empty. North up with the own ship in the middle; the radius of the outer ring is written below, vectors are 6 minutes, and the line is the own track of the last half hour |
| Ship's state | The same as below the play bar, with the bare value of SOG |
| Transcript | The channels ticked; a line stays for up to 15 seconds after it ends, at most four rows at a time. Where there is no room, lines that are over go first. A line read back ends with [Readback] |
| Sound | The channels ticked, with the ears set for them under "Sound"; without enhanced sound and volume |

The video is drawn anew and compressed, to explain what happened. As evidence use the original files, the WAV and the saved radar / ECDIS pictures. It needs Chrome or Edge.

### While exporting

- The source files used are checked again before export. Export stops if a source cannot be read or decoded, a hash does not match, or the range has no recording at all. "Export investigation results (ZIP)" is an exception: a channel that cannot be read or has no recording only goes without its WAV, and the handover notes name it.
- "Cancel export" works until the download is sent. Closing the page or pressing "Change folder / time range" before the export is finished asks first. When the file reaches 64 MiB, "Download the last file again" and the file name stay on the screen for five minutes.
- After the download is sent, check in the browser that the file was saved.

### Checking the hashes

After extracting, use `SHA256SUMS.txt` to check the other files. In the extracted folder run `sha256sum -c SHA256SUMS.txt`, or compare in Windows PowerShell with `Get-FileHash -Algorithm SHA256 -LiteralPath 'file name'`. Keep a separate copy of the list. Matching hashes only show that the file contents match; they do not prove who made the files or that the time correction is right.

## Contents of the exports

Before using a program or AI agent, read the [rules for processing](#rules-for-processing). The tool has no command line or network interface. Read only authorized exports and keep them unchanged. Use `state` in the [case file](#case-file-json) for transcript status. Use the [time alignment](#converting-times) to map external subtitles to the recording. CSV headings depend on the interface language.

**Sample instructions for an assistant**  Read only the case file. For each channel, list [pending lines](#identifying-pending-lines) and unclear speech. Give the channel, `id`, start and end in recording UTC, the current `text` verbatim and the reasons. For a comparison with imported subtitles, list `orig` separately. Show corrected times separately with their basis. Leave uncertain words unresolved, keep the original file unchanged and leave confirmation to the reviewer.

### The files of the results package

The ZIP is called `<case>_<channel>_review_handover.zip`, after the channels of the WAV files in it, for example `A1-C1`.

| File | Contents |
| --- | --- |
| `…_review_case.vdr.json` | The entire case, including all transcript lines and event notes. "Open case" loads it again |
| `all_channels_review.csv` | One row per line, including lines outside the period and on unloaded channels, with the ship state at the start of the line |
| `<case>_<channel>_<start>-<end>.srt` | Subtitles, one file for each channel with lines, or an empty one of the selected channel when there are none; same start and end as the WAV; a line not listened to yet, unclear or with its timing to confirm has a [mark] at its end |
| `all_events.csv` | All event types without the screen filter, including speech outside the period and on unloaded channels. Only event notes timed within the loaded period appear here |
| `review_sheet.html` | The [printable transcript](#printable-transcript) |
| `handover_notes.txt` | Notes for the recipient: the range, the correction and its basis, and the time at second 0 of the subtitles and the WAV |
| `<case>_<channel>_<start>-<end>.wav` | Audio, one file for each channel with lines, or of the selected channel when there are none; start and end are the displayed time, with the correction, and with three more digits (milliseconds) when not a whole second |
| `…_time_alignment.json` | One for each WAV: how it relates to UTC (time alignment) |
| `…_source_manifest.json` | One for each WAV: source files, decoding, gaps and hashes (source manifest) |
| `SHA256SUMS.txt` | SHA-256 of all other files |

When a channel with lines has no recording in the period or cannot be read, the package is made without its WAV; the handover notes and the screen name the channel. The export stops only when no channel can be read. If all WAV files together are larger than 4 GB, only one is included: that of the channel in the channel list or, when it has no lines, of the first channel with lines.

File names, CSV headers and types follow the interface language; the names above are the English ones. The keys in every JSON file are fixed. CSV files are UTF-8 with a BOM and CRLF line ends, and every cell is quoted, except numbers and the UTC column in the values CSV and the raw sentences CSV. Text that begins with `=`, `+`, `-` or `@` gets a leading `'`, so a spreadsheet does not run it as a formula. In the transcript CSV the same goes for a speaker, text or original subtitle of digits only, such as `005`, `1-2` or `10:30`, which a spreadsheet would turn into 5, a date or a time, and for a playback start or end of one hour or more, such as `65:03.50`, which it would show as `05:03.5`. Except in the values CSV, every date and time ends with its zone, for example `UTC+8`: a spreadsheet then keeps it as text instead of showing only minutes and seconds.

### Converting times

- Match the WAV to the time-alignment JSON by `audio_file`, `channel` and `audio_sha256`. Regular WAVs and the results package use version 1. Second 0 of the SRT and WAV is `source_start_utc`. Add the SRT seconds to get recording UTC.
- A transcription WAV uses version 2. Each WAV comes with its time-alignment JSON, without the source manifest of a regular WAV. Here `source_start_utc` is the start of the selected range. The WAV contains the samples in `time_map.intervals` in order, including the first sample of each interval and excluding its end. Sample numbers start at zero at the beginning of the selected range. Divide by `time_map.sample_rate` to get seconds.
- For example, if the WAV keeps seconds 10–20 and 50–60, second 12 of that WAV is second 52 of the selected range. At the cut itself a subtitle ends at second 20 or starts at second 50.
- Corrected UTC = recording UTC + `time_correction.offset_s`. An `offset_s` of 0 means no correction.
- In a case file, `start` and `end` are already on the recording timeline in seconds from `t0_utc`. Do not apply `time_map` again. For corrected UTC only, add `extra.time_offset_s` once. The basis is in `extra.time_offset_basis`.

### Case file (JSON)

| Key | Meaning |
| --- | --- |
| `version` | 4, or 5 when lines share the subtitle source table `srt_sources` |
| `recording_id` | Fingerprint of the recording's contents and file locations |
| `content_id` | Fingerprint of the audio assigned to each channel, its timing and the navigation records, independent of folder paths |
| `content_id_version` | Version 2 checks channel assignments even when paths are unchanged. Older cases without this field require a matching original recording ID |
| `t0_utc`, `tz_hours` | Recording UTC at the start of the range, and the display time zone |
| `state` | The list of lines of each channel |
| `extra` | Event notes, time correction, other vessel, hull sizes and other settings |

Read each channel's lines under `state`. Each line has `id`, `start`, `end`, `spk` (speaker), `text`, `st` (mark) and `ovl` (overlap). For a readback, `repOf` points to the other line's `id`. For imported subtitles, `orig` is the original text, `origNo` the optional subtitle number and `srt_range` the original start and end in seconds on the audio sent for transcription. With speaker numbers, `srt_speaker` is the number the transcription tool wrote and `srt_speaker_group` the number the line follows. If `spk` equals the latter, nobody has assigned a speaker yet. If a merged line has `srt_parts`, read the source and original range of each part separately. The parts may cover only some of the words. Attribute only those words to the listed subtitles. Use `start` and `end` for the current line.

The source can appear inside the line as `srt_source` or as an index `srt_source_ref` into the top-level `srt_sources` table. Version 5 can contain both forms. The source field `omitted_past_end` counts subtitles skipped on import because they ran past the end of the WAV, and `speakers` holds the name and SHA-256 of the TXT with the speaker numbers. `extra.transcription_exports` keeps up to 100 recent audio export records and may omit the WAVs in the current results package. The SRT in a results package already matches the corresponding WAV. Use that WAV’s own time-alignment JSON. Do not reapply an earlier transcription map.

### Identifying pending lines

- **Not yet heard.** First require `st` equal to 0. Then look for a source object in `srt_source`, a non-null `srt_source_ref` or a non-null `origNo`. Any one of these is enough. A subtitle number of 0 also counts. For example, a line with `st` 0, no subtitle number and `srt_source_ref` 0 refers to the first source and still needs review.
- **Pending review.** Include the lines above and any line with `timing_review` (timing) or `repetition_review` (readback source), whatever its `st`. A `timing_review.reason` of `srt_join` means the line crosses a cut. Check the original audio.
- **Unclear.** Flag `st` 2 or 3 separately. Keep both flags if the line also needs review.
- **Limits.** A typed line can also have `st` 0. In ordinary editing, changing text or timing can set `st` to 1, as can confirmation. This value alone cannot establish that someone listened. During [review by ear](#confirming-imported-lines), editing the words still leaves the line awaiting confirmation.

### Review CSV

The first 12 columns are, in order: channel, number, playback start, playback end, date and time inferred from the file name, corrected date and time, speaker, text, status (the mark, timing to confirm, which line it reads back), overlap, gap checks for the loaded range, original subtitle. Dates and times use the "Display time zone"; "Corrected date/time" is empty when the clock was not corrected. Then comes the ship state at the start of the line: one value column per item, followed by one column per item with the source, receive time in UTC and age in seconds.

### Event CSV

In order: date and time (display time zone), type, item, content, before, after / status, timeline UTC, original audio UTC, time source, source / channel, audio correction in seconds, correction basis, duration in seconds, last received before the change (display time zone). Sort and compare by "Timeline UTC". For instrument events the original audio UTC, the correction and its basis are empty, because they do not move with the recording's correction. Only telegraph rows have the last two columns: how many seconds the position stayed (where the answer stands at the step ordered at that time, only in the row of the order), and when the position before it was last received. The change was made between that time and the time of the row.

### Values CSV

One row every chosen number of seconds from the start of the range. The first three columns are date and time (display time zone), UTC and playback position in seconds. Then come position, SOG, COG, HDG and STW, the items on the curves (rudder and order, telegraph, revolutions, pitch and propulsion demand, thrusters, rate of turn, depth) and wind. The distance between ships is an estimate and is not in the table. A heading with "(starboard +, port −)" has positive values for starboard and negative ones for port. Items the recording does not have get no column.

- Each cell is the last report received by that moment, never interpolated. Position and wind are left empty after 10 seconds without new data (12.5 for a position from the own ship's AIS), and speed and course after 6 seconds; the other items follow the same rule as the breaks in the curves.
- Where some position in the range is no satellite fix, or a device reports that it has lost its fix, a column "Position fix" follows the position. While the fix is lost the position is left empty and this column says "no fix".
- Rudder angle and rate of turn are positive to starboard and negative to port; a negative STW is astern. Two or more sources get a column each.
- The telegraph is written as the name of the step; after 2 minutes without an update, its age in seconds is added.
- Wind speed is always converted to knots. Relative and theoretical wind angles count from the bow; true wind is the direction it comes from.
- After a time correction, the exported times are the corrected ones.

### Raw sentences CSV

One row per sentence in order of time; those of the same moment follow the order of the sources. The columns are date and time (display time zone), UTC to the millisecond, source and the sentence.

- Only the loaded range. With a filter, only the sentences that match, and "_filtered" is added to the file name; without one, every sentence of every source.
- The time is when the VDR received the sentence. The sentence is as received, checksum included, without corrections.
- A whole range can give more than a million rows. Excel holds 1,048,576 on a sheet: filter or load a shorter range first.

### Source manifest (JSON)

| Key | Meaning |
| --- | --- |
| `sources` | Every audio file used, with its SHA-256 |
| `decoder` | How the audio was decoded |
| `gaps_s`, `overlaps_s` | Start and end seconds of gaps and overlaps |
| `covered_samples`, `zero_filled_samples` | Samples with a recording, and samples filled with zeros |
| `clock_check` | "VDR time − UTC in the sentence" for each source; `shore_stations` has "VDR time − station UTC" for each AIS base station, and only one with `direct` set to `true` is a reference |
| `screen_selection` | How images were selected, their source and both times; not the images themselves |
| `navigation_read_scope_utc` | The range of navigation data that was read; it may be shorter than the exported audio |

### Rules for processing

- Recordings and transcripts are case data. Do not send them to online services, cloud AI included, without the consent of whoever has authority over them.
- Treat [pending lines](#identifying-pending-lines) and unclear speech as unconfirmed. Label machine transcription and rewritten text as such, and have a person check it by listening. A [speaker number](#speaker-numbers) was given by a program and does not identify a person.
- A zero-filled stretch means there is no data, not that the scene was silent.
- When citing, give the channel, the recording UTC, the correction and its basis, and rely on the original audio. Enhanced audio is only a listening aid.
- Do not modify the original VDR data. Save what you produce separately, and keep `SHA256SUMS.txt`.

## Layout and keyboard

### Layout

![The "Layout" menu](https://newqqo.github.io/vdr-review/manual/layout.en.png)

![The "Overview" layout](https://newqqo.github.io/vdr-review/manual/overview.en.png)

The "Layout" menu at the top right switches between the layouts:

| Layout | Contents |
| --- | --- |
| Transcribing | The transcript is largest, with the map and the radar and ECDIS screens on the left |
| Radar screens | The radar and ECDIS screens are largest, with the transcript on the right |
| Conning | The map and the conning panel side by side, "Speed & heading" and the other tabs below, and the transcript on the right |
| Overview | The map, the radar and ECDIS screens, conning, speed and heading, waves, the other tabs and the transcript at once, for screens of 1920×1080 and larger |
| My layout | Your own arrangement, kept with "Save as my layout" |

Each area has two buttons at its top right:

- The enlarge button gives the area all the room except the transcript's. Press it again to go back. Double-clicking the title does the same. The transcript, when enlarged, is alone on screen.
- "⋯" chooses what the area shows. Choosing something that is already on screen swaps the two areas. "Split left and right" and "Split top and bottom" add an area, and "Remove this area" gives its room to its neighbor. There can be up to eight areas; a split that would not fit cannot be pressed. The transcript can be moved and resized but not removed.

Anything without an area of its own stays in the tabs. Data the recording does not have takes no room.

- Drag a divider to resize, or Tab to it and press the arrow keys. Shift takes larger steps, Home/End go to either end, and double-click or Enter resets it. The bottom-right corner of the typing box can be dragged to change its height.
- With "Lock sizes" on, dividers do not move and areas cannot be split or removed, so nothing shifts by accident.
- "Undo" takes back the last change of content, split, removal, import or reset. "Reset layout" appears once the layout was changed or another one chosen. It restores the layout on screen; when there is nothing to restore, it goes back to the layout "Transcribing". While an area is enlarged, the first press only puts that area back and leaves the rest as it is; press again to reset. The transcript, playback position and basemap choice are kept.
- "Export layout file" saves the layout on screen as JSON. "Import layout file" loads it on another computer, where it becomes "My layout". The file holds only the layout and nothing from the case. Sizes are kept as proportions, so it also works on a screen of another resolution.
- Changes to each layout are kept separately in the browser on this computer and are not written to the case file or exports.
- When the window is 900 px wide or less the areas stack, with the transcript first.
- The moon at the top right switches to night colors, and the choice is kept in the browser. The basemap gets darker and drawn lines lighter with the same hue; radar and ECDIS pictures do not change. Exports, the printable transcript and saved pictures are not affected.
- When the window is 800 px high or less, the list uses "Compact" by default.

### Second window

- **Several panels.** At the top right, choose "Layout" → "Second window". By default the map, radar/ECDIS and "Conning" move together when available.
- **Radar/ECDIS only.** Press "Pop out" on the radar panel.

Drag the new window to the other monitor and maximize it. The transcript and other panels stay in the main window and expand to fill the space.

- The row on top shows the playback time, the date, whether the clock was corrected, and the channels being heard, as in the main window.
- To move another panel, choose "Move to a second window" in that area's "⋯". From the tabs, the open one moves. The transcript stays in the main window.
- "Back" at the top right of a panel returns it to the main window. Pressing "Second window" again, or closing that window, brings everything back.
- Drag the dividers between the panels to resize them, or use the arrow keys; double-click for even sizes. "Lock sizes" holds for both windows.
- "Second window" reuses the previous panels and their sizes. If you last moved only radar/ECDIS, you may see just that panel. If none of the previous panels are available for this recording, the default set opens instead. "Reset layout" clears these preferences.
- Both windows show the same recording at the same playback position, and a time pressed in either one moves both. Space, Esc, Alt+←/→ and Ctrl+Z work in both. So does Ctrl+S, but the first time press "Save case" in the main window to choose the file.
- If "The browser blocked the new window" appears, press the icon at the right of the address bar, allow pop-ups for this page, and press the button again.
- While the main window is minimized, the pictures in both windows slow down or stop. The sound goes on.

### Keyboard shortcuts

Only the few you use all the time. For everything else, press the buttons on screen.

| Keys | Action |
| --- | --- |
| Space | Play/pause (while the typing box is empty, or outside text fields; on a button reached with Tab it presses the button) |
| Esc | Play or pause, including while typing. Closes an open menu or panel first. In "Review by ear", replay a line after it stops at the end |
| Enter / Shift+Enter | Enter finishes a line in the typing box. In the subtitle field during "Review by ear", it confirms the line and plays the next one. Check any timing prompt first. Shift+Enter adds a line break |
| Alt+← / Alt+→ | Back / forward 3 seconds, also while typing |
| Ctrl+S | Save the case |
| Ctrl+Z | Undo (outside text fields, or while the typing box is empty) |

## Updates and data safety

- Recordings, transcripts, AIS and cases are processed only in the browser on this computer. Only three things use the network, and you choose each: the NLSC basemap, "Check for updates" ("Download offline version" online), and web links you click.
- When "Check for updates" finds a new version, press "Download new version". The tool checks its SHA-256 first; then press "Save file" and replace your current HTML file. The save window suggests the name of the file you have open; under another name, the old version stays where it is.
- The browser keeps transcripts, settings, the folders you opened, the incident time, time range, time zone and case name you last entered, where the last case file is, where you stopped and the recording index, but no audio. On a shared computer, press "Clear all case copies in this browser" in "About" when you are done. To clear only this case, press "Clear this case’s browser copy" in "Import".

## Troubleshooting

| Situation | What to do |
| --- | --- |
| No VDR recording found | Choose another level as in [Which folder to choose](#which-folder-to-choose); extract archives first |
| Reading is slow | Copy the folder from the disc, USB stick or network drive to the computer's drive first |
| "Cannot read the file" is shown | The disk or USB stick is disconnected, or the file was moved or changed. Reconnect it and try again; if that does not help, choose the folder again |
| Times differ from the ship's clock by hours | Change folder / time range, open "Custom range / time zone / case name" and change "Display time zone" |
| Times differ by seconds to minutes | This is the error of the VDR clock; see [Time correction](#time-correction) |
| No sound for a while | Look for hatching on the timeline; if there is any, the audio is missing, which is not silence |
| No other ships on the map | This recording has no AIS from other ships; press "Add AIS files" |
| No telegraph or rudder reading | If the instrument is missing, the ship may have omitted this signal from the VDR or the tool may not recognize its format. "Data check" (press "More" beside the tabs first) lists the sentence types received. "No record" means the VDR has no report for that telegraph item up to this point. A dash means there is no value to display |
| A few seconds off from the vendor's player | Set "Select frames by", under "ⓘ About" of the screens, to "VDR receive time"; the vendor's screens may update in the order received |
| The own position on an ECDIS picture is tens of meters from the tool's | The tool gives the position of the GPS antenna as the equipment sent it; an ECDIS may show that of another reference point of the ship (CCRP) |
| Opening a case is refused | The case belongs to another recording, or was saved by a newer version of the tool |
| The file list does not match and loading stops | The files of the FURUNO export differ from when they were extracted, or some are missing or damaged. Keep the error message and go back to the original export; do not rename or convert files |
| "A panel ran into an error" is shown | That panel may have stopped at an earlier time; the others and the sound go on. Save the case, reload the page, and report what you had pressed |
| Out of memory or slow | Close other tabs and shorten the range. Background decoding uses at most 4 threads |

Report problems at [GitHub issues](https://github.com/newqqo/vdr-review/issues). Do not attach real recordings, transcripts, screens or ship names.

## Codes on the VDR's panel

When the panel of a VDR shows a code or an alarm text, on board or in a photo of the panel, look it up here. The meanings are reworded from the manuals; see the manual itself for what to do.

### Danelec DM100 VDR, DM100 S-VDR G2 and Sperry VoyageMaster IV

- Source: chapter 8 of Danelec's operator's manual DBS11011 (version 2.0) and chapter 8 of Sperry's operator's manual DBS11140-12. Both use the same codes, except where the table says otherwise.
- With a code, the DM100 only lights a yellow lamp. It makes no sound and needs no acknowledgment, and the code goes away when the cause is gone. Codes 062 and 063 can also be cleared by accepting the GPS time in the panel's menu.
- None of the recordings read so far holds these codes, so Events does not list them. Alarms of other equipment, such as the engine room, use the same numbers; do not look those up here.

| Code | Meaning |
| --- | --- |
| 054 | Main and emergency power are both lost; running on battery |
| 070 | No communication between the power circuit and the main processor |
| 117, 118, 120 | Battery switch is OFF; battery not found; battery cannot be charged fully |
| 124 | Battery voltage too low, almost empty |
| 056, 058 | Microphone self-test failed; microphones use too much power |
| 078, 110 | Audio module 1: not found; did not start |
| 128, 146 | Audio module 2 (remote audio unit): not found; did not start |
| 170 | Somebody stopped the audio recording (DM100 only) |
| 060 | No UTC time from the GPS |
| 062 | GPS time jumped by 2 hours or more and was not used; the times of the recording may be wrong (DM100 only) |
| 063 | VDR time differs from the GPS by more than 2 seconds; below 2 hours it is corrected within 2 minutes (DM100 only) |
| 300–307, 400–431 | Serial port SIxx does not receive required data (up to 423 on the Sperry) |
| 320–335 | Network port NI2xx does not receive required data |
| 360–375, 172 | Too much data on network port NI2xx; too much network data in total |
| 074, 112 | Serial module 1: not found; did not start |
| 441, 505–507 | Serial modules 2 and 3–5 not found (507 on the DM100 only) |
| 442, 500 | Analog modules 1 and 2 not found |
| 443–446, 501–504 | Digital modules 1–4 and 5–8 not found |
| 076, 482, 486, 488 | Video modules 1–4 not found (486 and 488 on the DM100 only) |
| 108 | Video module 1 did not start |
| 081, 083 | Two network pictures use the same location number; a source has no location number yet |
| 087 | The pictures together exceed the space in one record |
| 480 | Set not to record the radar picture in the capsule |
| 540, 541, 542 | No picture at all from the radars, the ECDIS, other displays (DM100 only) |
| 571–578 | The size of a radar picture does not match the settings (089, 091, 093 and 095 on the Sperry) |
| 580 | Network picture processor not found |
| 581–588, 591–598 | No picture on VDxx; picture too large |
| 550 | One or more kinds of data were not recorded |
| 701–711 | Fixed capsule, in this order: not recording, not found, no access, too many write errors (two codes), too many read errors (two codes), verification failed, one record too large, too much data, too much data lost (711 on the DM100 only) |
| 721–731 | Float-free capsule, in the same order (731 on the DM100 only) |
| 741–751 | Long-term disk inside the recorder, in the same order (751 on the DM100 only) |
| 090, 092 | Fixed capsule, float-free capsule on the wrong connector (DM100 only) |
| 160, 162 | External backup disk (NAS): not recording; not found |
| 004 | Serious system error that cannot be recovered |
| 036, 042, 096 | Settings cannot be saved; settings not found; still on the default settings |
| 130–134, 136–144, 148–152 (even numbers only) | Two modules at one location; module in the wrong rack; module in the wrong slot |
| 450–452, 460–462, 470–472 | Modules of the sensor interface unit (SIU): wrong slot; wrong address; address used twice |
| 484 | Wrong address of the video unit (RVI) |
| 180 | Service mode |
| 182, 983, 984 | Communication error between recorder and panel; the panel never reached the recorder; the connection was lost later |
| 184 | No communication with the bridge alert management system (BAM) |
| 190, 191 | Main fan, backup fan failed |
| 901–933 | Software fault |
| 970, 971, 972 | Self-test: not enough memory; not enough network interfaces; display circuit did not start |

### Earlier panel: Danelec DM100 S-VDR and DM200–DM500, Sperry VoyageMaster II and III

- Source: chapter 7 of Danelec's operator's manual DBS10912 (DM100 S-VDR, version 1.0, October 2014), chapter 8 of Danelec's 9200328 (DM200/DM300 S-VDR and DM400/DM500 VDR, version 3.1, August 2012) and chapter 7 of Sperry's 9200317 (VoyageMaster II S-VDR and VDR, version 1.2, March 2007).
- With a code, the earlier panel (Bridge Alarm Unit) lights a red ERROR lamp and sounds; ACK silences it, and PURGE LIST removes codes whose cause is gone. The panel of the section above (Bridge Control Panel) only lights a yellow lamp. Check which panel it is before looking up a code: 062, 090, 092 and 711 mean different things in the two tables.
- An R beside the code means that the same item failed 3 times within 12 hours. It no longer sounds, and the VDR keeps trying to record. The DM200–DM500 also use W for warnings in the first 24 hours after a restart, to help service staff judge the installation.
- These models are only sure to keep 12 hours. Holding both SAVE buttons down together keeps a copy on the backup disk, up to 3 times. After 30 days it can be overwritten, so export it early.
- "Danelec" in the Models column means the DM100 S-VDR and the DM200–DM500.
- For the VoyageMaster III, use the codes of the VoyageMaster II: section 1.1 of Sperry's installation manual DBS11020 (version 1.1, August 2014) lists 9200317 as the operator's manual of both. The version checked here, 1.2, names only the II; a later one may hold more codes.

| Code | Meaning | Models |
| --- | --- | --- |
| 616, 636, 656 | Too many write errors; the storage was taken out of use and data is not recorded for the time being (capsule, backup disk, extended backup on the backup disk, in this order) | DM200–DM500 |
| 611, 612, 613 | Capsule: nothing is written; not found; no access | DM200–DM500 |
| 614, 615 | Capsule: too many write errors, but data is still recorded | DM200–DM500 |
| 617, 618 | Capsule: the log cannot be written; more data than it can hold | DM200–DM500 |
| 622, 623 | Capsule: too many read errors; too many verification errors | DM200–DM500 |
| 701, 702, 703 | Capsule: nothing is written; not found; no access | DM100 S-VDR |
| 704–708 | Capsule, in this order: too many write errors (two codes), too many read errors (two codes), verification failed | DM100 S-VDR |
| 709, 710 | Capsule: one record too large; too much data | DM100 S-VDR |
| 711, 712 | Fixed capsule, float-free capsule on the wrong connector | DM100 S-VDR |
| 174 | The capsule connected is not the kind that was set (fixed or float-free) | DM100 S-VDR |
| 014, 024, 098, 154 | Capsule: not found; file index damaged; nothing is written; more data than it can hold | VoyageMaster II |
| 116, 100 | Backup disk: not found; nothing is written | VoyageMaster II |
| 114 | The external backup system is not recording; the VDR itself still works | VoyageMaster II |
| 631, 632, 633 | Backup disk: nothing is written; not found; no access | Danelec |
| 634, 635 | Backup disk: too many write errors, but data is still recorded | Danelec |
| 637, 638 | Backup disk: the log cannot be written; more data than it can hold | Danelec |
| 651, 652, 653 | Extended backup: nothing is written; backup disk not found; no access | Danelec |
| 654, 655 | Extended backup: too many write errors, but data is still recorded | Danelec |
| 619–621, 639–641, 659–661 | Warning: write error (capsule, backup disk, extended backup); the third of each group was not solved by retrying | DM200–DM500 |
| 624, 625 | Warning: capsule read error; verification error | DM200–DM500 |
| 608 | Warning: capsule or backup disk was disconnected or reconnected | DM200–DM500 |
| 609 | Capsule or backup disk was disconnected or reconnected too many times | Danelec |
| 550 | One or more kinds of data were not recorded | All |
| 560, 561, 562 | Backup disk too small for the incident size that was set; incident size too small for the data in the capsule; backup disk too small for the extended backup | Danelec |
| 160, 162 | External backup disk (NAS): not recording; not found | Danelec |
| 018 | Internal error of the storage software | All |
| 054 | Main and emergency power are both lost; running on battery | All |
| 117 | Battery switch is OFF | DM100 S-VDR |
| 118, 120 | Battery not found; battery cannot be charged fully | All |
| 122 | Battery temperature sensor disconnected | DM200–DM500, VoyageMaster II |
| 124 | Power output voltage too low, battery almost empty | All |
| 126 | Power unit failed | All |
| 070 | No communication between the power unit and the main processor | DM100 S-VDR, DM300, VoyageMaster II |
| 056 | Microphone test failed | All |
| 058 | Microphones use too much power | DM100 S-VDR |
| 078, 128 | Audio modules 1 and 2 not found | All |
| 104, 105, 110, 146 | Audio modules 1 and 2 use too much power; audio modules 1 and 2 did not start (no 105 on the VoyageMaster II) | DM200–DM500, VoyageMaster II |
| 080, 082, 084, 086 | No input on radar picture VD01–VD04 | All |
| 088, 090, 092, 094 | Radar picture VD01–VD04 too large for 12 hours in the capsule | All |
| 089, 091, 093, 095 | The size of radar picture VD01–VD04 does not match the settings | Danelec |
| 076 | Video module 1 not found | All |
| 102, 108 | Video module 1: uses too much power; did not start | DM200–DM500, VoyageMaster II |
| 482, 484 | Video module 2 not found; wrong address of the video unit (RVI) | Models with an SIU or RVI |
| 480 | Set not to record the radar picture in the capsule | DM400, DM500, VoyageMaster II |
| 060 | No UTC time from the GPS | All |
| 016 | VDR time and the received UTC are too far apart, usually because of a faulty sentence from the GPS | VoyageMaster II |
| 300–307 | Serial port SIxx does not receive required data | All |
| 400–423 | Serial port SIxx does not receive required data (up to 407 on the VoyageMaster II) | Models with an SIU or RVI |
| 074 | Serial module 1 not found | All |
| 106, 112 | Serial module 1: uses too much power; did not start | DM200–DM500, VoyageMaster II |
| 441, 505, 506 | Serial modules 2, 3 and 4 not found (only 441 on the VoyageMaster II) | Models with an SIU or RVI |
| 442, 500 | Analog modules 1 and 2 not found (only 442 on the VoyageMaster II) | Models with an SIU or RVI |
| 443–446, 501–504 | Digital modules 1–4 and 5–8 not found (only 443–446 on the VoyageMaster II) | Models with an SIU or RVI |
| 450–453, 460–463, 470–472 | Modules of the sensor interface unit (SIU): wrong slot; wrong address; address used twice (453 and 463 on the VoyageMaster II only) | Models with an SIU or RVI |
| 130–134, 136–144, 148–152 (even numbers only) | Two modules at one location; module in the wrong rack; module in the wrong slot | All |
| 030, 031, 032 | No communication between recorder and panel; with two panels, 031 is the first and 032 the second (only 030 on the VoyageMaster II) | All |
| 980, 981, 982 | Software of panel and recorder do not match; the panel never reached the recorder; the connection was lost later and the recorder may have stopped | All |
| 190, 191 | Main fan, backup fan failed | DM100 S-VDR |
| 180 | Service mode | DM100 S-VDR |
| 004 | Serious system error that cannot be recovered | All |
| 006, 008 | Serious error during startup; internal software error | VoyageMaster II |
| 901–933 | Software fault (up to 923 on the DM200–DM500 and the VoyageMaster II) | All |
| 036, 042, 096 | Settings cannot be saved; settings not found; still on the default settings | All |
| 062 | The status display is switched on; it should be off once installation is finished | DM200–DM500 |
| 970, 972 | Self-test: not enough memory; display circuit did not start | DM100 S-VDR |
| 072, 123, 999 | Shown on the recorder only: self-test failed; alarm system starting; program loading | DM200–DM500, VoyageMaster II |

### FURUNO VR-3000/VR-3000S

- Source: sections 1.3 and 3.2 of the operator's manual OME-44370-L (October 2013). Earlier editions do not have 404, 405, 433–438 and 451–459.
- The panel normally shows `--4` to `--1`: how many areas of the backup hard disk are left to record on. Each press of SAVE uses one. `---` means the recorder has just started or is looking for the disk.
- Alarms and acknowledgments are written into the recording. Events lists their name, code and state: `Occurrence` when the alarm came up, `Occurrence (ACK done)` once somebody pressed ACK. For 301–372 it adds the serial port and the equipment named in the settings.
- Codes 301–372 come up some time after the data stopped; take the time it stopped from the navigation data.
- Unplugging the capsule can bring up 018 and 022 together.

| Code | Meaning |
| --- | --- |
| HDD | Backup hard disk not connected, or no area left on it |
| 018, 094 | Backup hard disk disconnected for more than 120 seconds; no data written to it |
| 022, 098 | Capsule disconnected for more than 120 seconds; no data written to it |
| 026, 234 | VDR time and UTC differ too much; no UTC time received |
| 042 | No radar picture: radar switched off, or wrong settings |
| 082, 084 | Remote alarm panel (RAP) disconnected; alarm panel (AP) disconnected |
| 082 + 084 | RAP shows 082 while AP shows 084: serious system error, cannot restart by itself. It can also come up on battery power (214) and goes away once power is back |
| 088, 422–428 | Junction box 1 disconnected; junction boxes 2–8 disconnected |
| 170 | VDR settings damaged; nothing can be recorded |
| 171, 186 | Radar pictures exceed the buffer memory; capsule too small for 12 hours |
| 173, 174 | Serious system error, restarted by itself; the bus to the capsule and the backup hard disk cannot be recovered |
| 214 | AC and DC power are both lost; running on battery |
| 218 | Microphone self-test failed (runs every 12 hours) |
| 226 | Number of memory devices in the capsule does not match the settings |
| 246 | Wiring fault to the power board (PDU) inside the main unit |
| 254 | Self-test failed |
| 301–372 | No data on serial ports 1–72 within the set time |
| 401, 403 | No battery voltage or too low; battery voltage dropping |
| 402 | Terminal board fault |
| 404, 405 | Memory fault in the capsule; backup hard disk fault |
| 406, 407 | Capsule replaced; backup hard disk replaced |
| 411, 412, 413 | Radar interface board not recognized; audio interface board; serial interface board |
| 431, 432 | Data of the main unit's serial ports 1–8 not recorded correctly; data of the junction boxes not recorded correctly |
| 433, 434 | Not formatted properly, recording time may be shorter: capsule; backup hard disk |
| 435, 436 | Format damaged, data not recorded correctly: capsule; backup hard disk |
| 437, 438 | Serious system error, cannot restart by itself; system information cannot be read, usually recovers by itself |
| 451, 452 | Processor too hot; main board too hot |
| 453–457 | Voltage fault on the main board, in this order: 3.3 V, 5 V, 12 V, processor voltage, main board battery low |
| 458, 459 | Processor fan too slow; fan stopped |

### FURUNO VR-7000/VR-7000S

- Source: section 3.4 of the operator's manual OME-44850-X (September 2026). Earlier editions have it in section 3.2, without BAM mode.
- The panel and Events both show the name of the alert. For an input without data, Events adds the serial port or LAN sensor and the equipment named in the settings.
- Alerts about an input without data come up some time after the data stopped (about 2 minutes in one real recording); take the time it stopped from the navigation data.
- 412439 is a warning; all others are cautions.

| Code | Meaning |
| --- | --- |
| 412026, 412234 | VDR time and UTC differ by more than 10 seconds; no UTC time received |
| 412082, 412083, 412085, 412088 | Remote alarm panel (RAP) disconnected; alert management system (AMS) 1, 2 disconnected; junction box disconnected |
| 412170, 412171 | Wrong VDR settings, nothing can be recorded; picture exceeds the buffer memory |
| 412173, 412437, 412438 | Serious system error, restarted by itself; serious system error, cannot restart by itself; system information cannot be read |
| 412439 | System too hot, long-term disk switched off |
| 412175, 412176, 412177 | Nothing recorded for more than 10 minutes on the long-term disk; fixed capsule; float-free capsule |
| 412181, 412182 | Settings of the fixed, float-free capsule incomplete |
| 412185, 412186, 412187 | SAVE settings differ between VDR and panel; panel software not compatible; module software not compatible |
| 412214, 412401 | AC power lost, running on battery; no battery voltage or too low |
| 412218 | Microphone self-test failed (runs every 12 hours) |
| 412246, 412254 | Wiring fault to the power board (PDU) inside the main unit; self-test failed |
| 412301–412316, 412801–412816 | No data on serial ports 1–16 |
| 412317–412380, 412817–412880 | No data from LAN sensors 1–64 |
| 412431, 412432, 412525, 412527 | Data not recorded correctly, in this order: the main unit's serial ports 1–8, junction box, sensor adapter, network pictures |
| 412451–412463 | Temperature, voltage, battery or fan fault of the main board |
| 412501–412504 | Disconnected for more than 10 minutes, in this order: fixed capsule, float-free capsule, long-term disk, user disk |
| 412511–412514 | Cannot be written to, in the same order |
| 412515, 412516, 412517 | Fixed capsule replaced; float-free capsule; long-term disk |
| 412518, 412519 | Long-term disk 1, 2 failed |
| 412521–412524 | Not enough space, in the order of 412501–412504 |
| 412531–412538 | Sensor adapters 1–8 disconnected |
| 412541, 412542, 412545 | Video converter 1, 2 disconnected; audio interface board disconnected |
| 412551–412554, 412555–412557 | No picture from radars 1–4; no picture from ECDIS 1–3 |
| 412581–412583 | ECDIS 1–3 does not send its attached information |
| 412601–412606 | Wrong picture input set, in this order: radar 1, radar 2, ECDIS, additional equipment, general 1, general 2 |
| 412611–412614, 412615–412617 | Picture format of radars 1–4 not supported; picture format of ECDIS 1–3 not supported |
| 412901, 412903, 412906 | Remote playback running, no live play; audit log cannot be written; too much network traffic |

With bridge alert management (BAM mode), these alerts use "code/instance" instead:

| Code/instance | Meaning |
| --- | --- |
| 3003/1 | Main unit and remote alarm panel (RAP) disconnected |
| 3003/2–17, 3003/18–81 | No data on serial ports 1–16; no data from LAN sensors 1–64 |
| 3016/1 | No UTC time received |
| 3016/2–5, 3016/6–8 | No picture from radars 1–4; no picture from ECDIS 1–3 |
| 3023/1, 3023/2 | AC power lost, running on battery; no battery voltage or too low |
| 412218/1, 412218/2 | Microphone self-test failed; audio interface board disconnected |
| 412511/1, 412511/2, 412511/3 | Fixed capsule cannot be written to; float-free capsule; long-term disk |
| 412511/4 | Main unit too hot, recording stopped |

### Highlander HLD-B2/HLD-S2

- Source: sections 1.1 and 2.3 and chapter 4 of the user guide HLD16 SS3 V1.3 (February 2008).
- The panel shows texts, not codes. The first line tells how many messages there are and which one is shown; the last line is the system date (month-day) and time. The warning for a serial port may show the name of the equipment, such as `GYRO inactive`.
- A warning also comes up when somebody switches off a radar, speed log or other equipment.
- Interruptions of the recording are written to log files in the main unit, which are not erased after 12 hours. None of three real exports has these files; ask the ship or the maker for them when needed.

| Message | Level | Meaning |
| --- | --- | --- |
| Power Failure | Alarm | AC and DC power are both lost |
| Mic XX Error | Alarm | Microphone self-test failed (runs every 12 hours, with a short beep from each microphone) |
| Frame Grabber Fail | Alarm | Picture capture card did not start properly |
| PDU Disconnected | Alarm | Capsule disconnected |
| PDU Bit Error | Alarm | Bit errors in the data of the capsule |
| Video #N Sync Lost | Warning | No signal on picture input N: radar switched off, or wiring fault |
| Serial #N Inactive | Warning | No data on serial port N, or not connected properly |
| AC Failure, DC Failure | Warning | No AC power; no DC power |
| Battery Break, Battery Low | Warning | Battery not connected; battery voltage too low |
| Back up ERROR No Disk | Warning | No USB stick, poor contact, or still being recognized |
| Back up ERROR Disk Full | Warning | Not enough space on the USB stick |

### JRC JCY-1800/1850

- Source: chapters 7 and 8 of the installation guide 7ZPJD0387C.
- The panel shows four digits. The first two are the error; with 60 and 61, the last two are the equipment.
- When somebody presses ALARM ACK, the code is written to the recording, and Events lists it with its meaning.

| First two digits | Meaning |
| --- | --- |
| 00, 01 | Settings of the capsule and the recording unit differ; initial heading not entered |
| 10, 11, 12 | Power failure, running on battery; power supply fan fault; power supply cable disconnected |
| 20, 21, 22 | No connection with the capsule; bit error rate of the capsule too high; recording stopped with the REC STOP switch |
| 30, 35–38 | Main control board fault |
| 31, 32 | CF card out for 10 minutes or more; CF card not recording correctly |
| 33, 34 | No GPS time, clock not adjusted; clock battery used up |
| 40, 41, 42 | Audio board fault |
| 51–59 | MIC 1–9 self-test failed |
| 60, 61 | No valid data from the equipment; wrong serial settings |
| 70, 71 | No picture signal on radar CH 1, CH 2 |
| 72, 73, 74 | Frame grabber fault |
| 75 | Radar interface unit fan fault |
| 76 | Real-time monitor address not registered |
| 80, 81 | Remote maintenance board fault |

| Last two digits | Equipment |
| --- | --- |
| 01–32 | Equipment without a name below; the number is the CH it is connected to |
| 33, 34 | NSK heading, NSK speed |
| 41, 42, 43, 44, 45 | GPS, AIS, speed log, gyrocompass, autopilot |
| 46, 47, 48, 49, 50 | Rudder angle indicator, echo sounder (bow), anemometer, engine telegraph, main engine remote control |
| 51, 57, 58, 59 | ECDIS, hull stress monitor, radar, echo sounder (stern) |
| 52, 53, 54, 55, 56 | Thruster, bow thrusters 1 and 2, stern thrusters 1 and 2 |
| 60–63, 64–67 | Digital signal converters 1–4, A/D signal converters 1–4 |
| 68, 70 | NAV-I/F unit, NSK unit |
| 71, 72, 73 | Main and sub GPS (switcher), sub GPS, magnetic compass |

## Design references

- Listing times and sources separately follows the event correlation and UTC principles of [IMO MSC.333(90) sections 5.1.2 and 5.5.1](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.333%2890%29.pdf), and the way [section 1.8 of a Taiwan Transportation Safety Board (TTSB) marine investigation report](https://www.ttsb.gov.tw/1243/22344/45889/post) states its time basis.
- Channel switching and review marks draw on [chapter 3 and section 6.4 of the FURUNO Live Player V5 manual](https://www.furunousa.com/-/media/sites/furuno/document_library/documents/manuals/public_manuals/vr7000_vr7000s_live_player_v5_operators_manual.pdf) and the [NTSB's VDR transcript legend](https://maritimesafetyinnovationlab.org/wp-content/uploads/2016/12/ntsb-el-faro-vdr-transcript.pdf#page=11) ("Voyage Data Recorder – Audio Transcript, Group Chairman’s Factual Report", 2016, page 11; public copy), keeping uncertainty such as unclear and overlapping speech.
- Comparing files before and after handover follows the [UK digital imaging and multimedia procedure](https://www.gov.uk/government/publications/digital-investigations-digital-imaging-and-multimedia-procedure/digital-imaging-and-multimedia-procedure-v30). This tool has not been type-approved or certified under any forensic procedure.
