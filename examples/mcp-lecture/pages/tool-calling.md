# How a model gets hands: tool calling

- The app gives the model a list of actions it may use.
- When the model wants one, it writes a structured request: “use `move_card` on issue 1387.”
- The app, not the model, runs the action and hands back the result.
- The model carries on with the result in front of it.
- AI apps have worked this way since 2023. MCP did not invent tool calling. It standardised how tools get plugged in.

::: curious
Search “function calling” in any AI provider's documentation.
:::
