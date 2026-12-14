# How do I report a security problem in burfdeck?

Please report it privately, not in a public issue, so it can be fixed before anyone else learns of
it.

On the repository's GitHub page, `outcrop-solutions/burfdeck`, open the **Security** tab and
choose **Report a vulnerability**. Only you and burfdeck's maintainers see the report. Say what you
found, which version of burfdeck it affects (the AppImage's file name has it), and how to make it
happen. A small deck that shows it, if a deck is involved, helps most.

We aim to answer within a week. Once there is a fix, it ships in the next release, and the
report is published with it, crediting you unless you would rather it didn't.

## What counts

burfdeck presents decks offline, with no network, so the things most worth reporting are those
that break that promise or reach outside a deck:

- a deck, theme or layout file that makes burfdeck read or write files outside the deck's project,
  run a program, or reach the network while presenting or exporting;
- the assistant tools, which the app serves on `127.0.0.1` while it is open, doing something for a
  program that is not the one the author connected;
- a live demo escaping its Docker container in a way its deck did not ask for.

A deck's live demos run what their author wrote, and may use the network when the author says so.
That alone is not a security problem.

Only the latest release is supported: a fix is not made for older versions.
