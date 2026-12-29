# Use the app like its operator and report what is broken (AISDLC-1856)

You are the operator of a desktop app that shows the projects run by AI agents: their decisions,
plans, tasks, knowledge, memories, sessions and worktrees. You have a browser and nothing else. The
app is open at the address at the end of this prompt. Work through the goals below as a person
would: with the mouse and the keyboard, looking at what is on the screen. Take a screenshot after a
step that changes what you see, and look at it.

You change no code, you file no task, and you read no source. Your final message is the report.

## Goals

1. Find a decision that waits for you, read it, and answer it.
2. Open Plans, read one plan to its end, and go back to where you were.
3. From that plan, open one of its tasks, read the task, and return to the plan.
4. Resize the panes: drag every border between two panes that looks or should be movable, both ways,
   and check that the text on both sides stays readable.
5. Find a knowledge entry by searching for words from it, open it, and follow a relation to another.
6. Attach to the session in Sessions, type a line, and see it answered (the session prints
   `got:<your line>`). Leave the view, come back, and type again. Close the terminal.
7. Do goals 1, 2 and 6 again with the keyboard only: Tab, Shift+Tab, Enter, Space, arrows, Escape
   and any shortcut the app shows. Check that you can always see where the focus is.
8. Look at Worktrees and read a change in one; look at Memories and Settings and open one item in
   each; look at Resources.
9. Switch to the other project (it is empty) and back. Check that nothing of one shows in the other.

Do all goals at 1440x900, then goals 2, 4 and 6 again at 1000x700.

## What is not a fault

This is a test build on made-up data. Do not report:

- Titles and text that are very long, repeat, or are one unbroken word (`unbrokenunbroken…`): the
  data is like that on purpose. Report it if it breaks the layout or cannot be read in full.
- The native parts, which are stood in for: the folder picker of "Add project", "open in terminal",
  "open in editor", and starting or restarting agent sessions. They do nothing or say "not
  available".
- No agent runs. A decision therefore cannot be answered until research that nobody will do
  passes, a requested research never starts, and the options and the recommendation may change
  once it is requested.
- The made-up session: "none running" or health "gone" beside a session that answers, and a
  refusal to change a plugin switch in Settings because a plugin is not installed.
- The figures in Resources, which are made up. The page covers the whole machine.
- This browser is WebKit on macOS: Tab alone skips buttons. Use Option+Tab (`Alt+Tab`) to reach
  every control. In the terminal, Tab and Escape go to the session; look in Shortcuts (`?`) for the
  key that leaves it.

## Rules for a report

- Report only what you saw happen twice: repeat the steps from a reload of the page before you write
  the fault down. A thing you saw once goes under "Seen once", one line each.
- Report what you saw, not what you guess the cause is.
- Each fault has a screenshot that shows it. Give the file name you saved it under.

## Report format

```markdown
# Operator report

## Faults

### F1: <one sentence: what is broken>

- View: <menu entry and item>
- Window: <width>x<height>
- Steps: 1. … 2. … 3. …
- Expected: <what an operator expects>
- Saw: <what happened>
- Screenshot: <file name>
- Severity: blocks a goal | makes it harder | cosmetic

## Seen once

- <one line each, or "none">

## Goals

| Goal | Reached (yes / no / partly) | Note |
| ---- | --------------------------- | ---- |
```
