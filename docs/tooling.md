# Local checks

Use Node.js 24 LTS, npm, and Git.

```sh
npm ci
npm run check
```

The checks validate generated adapters, skill conventions, Markdown, and local
behavior using disposable fixtures. They do not launch a model or publish.

Edit `model/harness-adapters.json` for adapter capabilities and
`plugin/everyharness.yaml` for plugin packaging. Run `npm run generate`
after changing either input.
