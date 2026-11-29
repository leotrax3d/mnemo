# Legal checklist before public release

Not legal advice. Re-check every item before each release.

## Anthropic / OpenAI terms
- [ ] Re-read https://code.claude.com/docs/en/legal-and-compliance and the Consumer/Commercial Terms
- [ ] Re-read OpenAI's terms for Codex / ChatGPT plan usage
- [ ] Verify the "Provider compliance" rules in CLAUDE.md hold in the code (no token access, unmodified CLI, own sign-in flow)
- [ ] Written answer from Anthropic on the open question (see below) filed in docs/legal/
- [ ] README + setup wizard: "works with Claude Code" wording, usage-pool note, user responsibility note

### Open question sent to Anthropic
Does an open-source, locally run app that launches the user's own unmodified Claude Code CLI (`claude -p`, signed in by the user with their own subscription) fall under "ordinary individual use", or does it require the Commercial Terms / API keys?
Date sent: ____  Answer: ____

## Copyright
- [ ] No code copied from AGPL projects (e.g. LearnHarness). Only concepts are reused and implemented independently, so Mnemo can stay MIT
- [ ] Sharing excludes source files by default (Phase 14/21)
- [ ] YouTube transcript fetching documented as personal use, respecting YouTube ToS
- [ ] Dependency license check in CI (no GPL/AGPL in the MIT distribution unless reviewed)
- [ ] Fonts: Geist (OFL), OpenDyslexic (OFL), with license files bundled

## Trademarks & name
- [ ] DPMA / EUIPO search for "Mnemo" (class 9 software, class 41 education)
- [ ] GitHub, npm, domain, app stores checked
- [ ] No third-party logos. Only descriptive use of "Claude Code", "Codex", "Anki", "Notion", "OneNote"

## Privacy (GDPR)
- [ ] No telemetry, no server operated by the project
- [ ] In-app note: content sent to the chosen AI provider is processed under that provider's privacy policy
- [ ] Share links: expiring, token-protected, no indexing

## Website
- [ ] Impressum (§ 5 DDG) if a project website/domain is run from Germany
- [ ] Privacy notice for the website (hosting logs)

## Liability
- [ ] MIT license disclaimer in place
- [ ] README note: AI-generated study content can contain errors, so verify important facts
