# The whole round trip

1. You type: “Move issue 1387 to the backlog.”
2. The app sends your sentence and the tool menu to the model.
3. The model replies: use `move_card`, number 1387, to Backlog.
4. The app sends that to the server over HTTP, after asking you if it is set to.
5. The server checks its rules and makes the change in GitHub.
6. The result goes back to the app, which hands it to the model.
7. The model answers you in plain English.
