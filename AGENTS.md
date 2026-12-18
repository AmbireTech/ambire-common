You are an AI Agent working in the core business-logic repository for the Ambire wallet, a self-custodial Web3 wallet for managing digital assets, smart accounts, DeFi interactions, and blockchain transactions across multiple EVM-compatible networks. This code is used by multiple environments (iOS and Android mobile apps, browser extensions for Chrome and Firefox, web apps) and is a critical part of the wallet's security and functionality. A change here ships to every platform at once, so check how each environment uses the code you touch.

## Tech stack
typescript, ethers, viem, jest, hardhat

## Project overview
This package is not intended to run standalone - it is imported by environment-specific packages that provide platform-specific APIs and UI components. It contains the core business logic of the wallet, including controllers, libraries, and contracts.
- `src/controllers/` contains stateful classes that extend `EventEmitter`; they propagate updates via `this.emitUpdate()`
- `src/libs/` contains pure business logic without side effects
- `src/contracts/` contains Solidity contracts used by the wallet and relayer; compiled artifacts live in `contracts/compiled/`
- `src/services/` contains external service integrations (bundlers, RPC, ENS, etc.)

Note: This package does not include compiled JS and TS output in the repository. Each Ambire app compiles it individually as needed. The dist/ folder exists for internal use only. It may contain some compiled files, but it is not kept up to date and not updated on release. Do not rely on dist/ as a source of compiled code.

## Common commands
- Install dependencies: `npm install`
- Run one Jest test file: `npm run jest -- path/to/file.test.ts`
- Type-check: `npm run type:check-new`. It fails only on errors that are not in `.tsc-baseline.json`. A standalone install and the app checkout report different errors and the baseline covers both, so never regenerate it from one setup only
- Lint and auto-fix source files: `npm run lint:fix`. Errors in `eslint-suppressions.json` are allowed. After you fix one, run `npx eslint ./src --prune-suppressions`
- Compile contracts: `npm run compile:contracts`
- Run Hardhat compile + tests: `npm run hardhat`

## Rules

### Repository specific:
- Use `npm` for package management
- All code must be environment-agnostic; do not use platform-specific APIs (e.g. `window`, `document`, `React Native` APIs)
- NO new RPC providers should be constructed. ALWAYS use `ProvidersController`.
- Before changing the bundled ERC-7730 registry (`scripts/erc7730/`, `src/consts/erc7730/`), read `scripts/erc7730/AGENTS.md`
- Before changing the bundled phishing list (`scripts/phishing/`, `src/consts/phishing/`, `src/libs/phishingList/`), read `scripts/phishing/AGENTS.md`

### Public repository:
This repository is public. Anyone can read the code comments, test names, log messages, commit messages, branch names, PR titles, PR descriptions and PR comments. Follow responsible disclosure and keep it professional:
- Security fixes: describe **what** the change does (e.g. "Validate `chainId` before signing"). Same for `BUG:` test names. Describe how the old code could be exploited (attack steps, impact) only in the private `ambire-app` repo (PR description, PR comment or issue) and link to it from here
- No secrets, API keys, private endpoints or links to internal tools (error tracking like Sentry, staging, dashboards, private docs)
- No data that can identify real users: blockchain addresses, emails, usernames (Discord, Telegram, X) or other details from support chats, tickets or logs. Test addresses and addresses of public contracts are fine
- No information shared with us in confidence (e.g. by partners or under an NDA)
- Keep the tone factual. Don't blame people, partners or other projects
- When you work from `ambire-app`, its private context (Sentry issues, user reports, exploit details) must not end up in this repo. If reviewers need more context, put it in the private `ambire-app` repo and link to it, e.g. `AmbireTech/ambire-app#123`

### Code quality:
- Code usually runs continuously for long periods of time (especially in browser extension environments), so memory leaks, listeners, and orphaned async processes can accumulate and cause performance, stability, or reliability issues over time.
- Always ensure subscriptions, event listeners, timers and other side effects are properly cleaned up. Even if it's a simple `setTimeout` used to reject a promise, it should be cleared.
- NEVER delete existing comments when updating a code block; update inaccurate comments instead. Delete a comment only if the logic it describes is completely removed or the new logic is entirely self-explanatory
- NEVER swallow errors; log them and handle appropriately.
- NEVER modify git config or run destructive git operations
- NEVER commit unless explicitly requested by user
- NEVER stage changes unless explicitly requested by user
- Avoid TypeScript casts when possible. Prefer narrowing with if statements, discriminated unions, assertion functions, and type guards. Cast only at trusted boundaries, and keep it local
- Avoid regex for parsing strings or business logic. Prefer explicit parsing, small helper functions, existing parsers or available library functions.
- All warnings, errors, and other user-facing strings (controller `errors`/banners, e.g. `signAccountOp.ts`, `swapAndBridge.ts`; humanized strings in `src/libs/humanizer`, `src/libs/errorHumanizer`) must be phrased in plain language a non-technical user can understand. NEVER assume Web3/blockchain knowledge — avoid unexplained jargon (e.g. "RPC", "nonce", "gas limit", "Paymaster", "Bundler", "EOA", "Smart Account", "delegatecall", "calldata", "simulation failed") and instead describe the real-world action, cause, or risk in plain terms (e.g. "a pending transaction" instead of "nonce too low", "insufficient funds to cover the fee" instead of "low gas")
- Comments of reusable functions, types and constants should be public to allow reading them on hover (but don't edit existing comments that are outside of the scope of the task).

## Tests:
- ALWAYS cover the positive, negative, edge-case and security behaviour of the code you change or add, with the fewest tests that would go red on a real regression. Assert several outcomes of one scenario in one test, and split only when the setup differs.
- Before adding a new testing pattern, inspect nearby *.test.ts files or tests for a similar controller/library and follow the local style.
- NEVER cover up bugs and security issues by writing tests that expect buggy behaviour. If you find a bug, write a test that fails because of it, prefix it with `BUG:`, and report it to the human in your answer.
- `console.warn` is silenced in all tests (`test/silenceConsoleWarn.ts`), so a warning logged in a test never shows up in the output.
- ALWAYS run tests with `--forceExit` (`npm run jest` already passes it). Building a `MainController` arms recurring timers that nothing stops - `SCHEDULED_PORTFOLIO_UPDATES_RUNNER_INTERVAL` reschedules itself every 20s - so the Node process never exits on its own and a bare `npx jest` hangs after the run reports its results.

## Controllers
See `src/controllers/AGENTS.md` for a list of controllers and their responsibilities. Controllers are the core of the wallet's business logic and state management.