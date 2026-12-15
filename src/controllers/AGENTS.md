This file contains information about the controllers in the Ambire wallet's business logic. Controllers are stateful classes that manage specific domains of the wallet's functionality, such as accounts, networks, transactions, etc. They extend from a common `EventEmitter` base class that allows them to propagate updates to the UI and other parts of the application.

## MainController
The **MainController** is the central orchestrator. It constructs every sub-controller in its constructor, wires their dependencies, and exposes the top-level public API that consumers invoke.

- MainController reads from sub-controllers directly via the public references it holds (e.g. `this.accounts.accounts`, `this.selectedAccount.account`).
- MainController updates sub-controllers either by **calling their public methods directly** (e.g. `this.keystore.lock()`) or by **passing callbacks into their constructors** (e.g. `portfolioUpdate`, `onBroadcastSuccess`, `onAddOrUpdateNetworks`). Use callbacks when the sub-controller needs to trigger a side-effect that spans multiple other controllers.

## Reading from other controllers
1. Pass the required controller (or interface) into the constructor.
2. Store it in a **private field** (`#controllerName`).
3. Read from it inside your methods.

```ts
export class MyController extends EventEmitter {
  #accounts: IAccountsController

  constructor(accounts: IAccountsController) {
    super()
    this.#accounts = accounts
  }

  doWork() {
    const acc = this.#accounts.accounts[0]
  }
}
```

## Updating other controllers
There are two patterns:

1. **Direct method call** – use when the caller already knows the target and the logic is simple:
   ```ts
   this.keystore.lock()
   ```

2. **Callback injected via constructor** – use when the sub-controller needs to call a main method or when calling methods of multiple controllers that are not otherwise present in the sub-controller:
   ```ts
   // In MainController
   new SwapAndBridgeController({
     portfolioUpdate: (chainIds) => {
       const networks = this.networks.networks.filter((n) => chainIds.includes(n.chainId))
       this.updateSelectedAccountPortfolio({ networks })
     },
     onBroadcastSuccess: this.commonHandlerForBroadcastSuccess.bind(this)
   })
   ```

## `withStatus`
`withStatus` is defined on the `EventEmitter` base class. It wraps an async method so the UI can track its lifecycle.

### How to use it
1. Declare a `STATUS_WRAPPED_METHODS` object at the top of the file:
   ```ts
   export const STATUS_WRAPPED_METHODS = {
     addAccounts: 'INITIAL',
     updateNetwork: 'INITIAL'
   } as const
   ```
2. Assign it to the `statuses` property on the controller:
   ```ts
   statuses: Statuses<keyof typeof STATUS_WRAPPED_METHODS> = STATUS_WRAPPED_METHODS
   ```
3. Wrap the public method:
   ```ts
   async addAccounts(accounts: Account[]) {
     await this.withStatus('addAccounts', async () => this.#addAccounts(accounts), true)
   }
   ```

### When to use it
- For **UI-facing async operations** that should show a loader and prevent duplicate submissions (e.g. unlocking the keystore, adding a network, selecting an account).
- Pass `allowConcurrentActions = true` when multiple independent actions need to run simultaneously.

### When NOT to use it
- **Never wrap methods that can hang** (e.g. transaction signing, hardware-wallet prompts, or any flow where the controller cannot abort or guarantee completion).
- Do not wrap internal helper methods; wrap the public entry-point only.
- Do not wrap background-interval handlers or fire-and-forget side effects.

## initialLoadPromise
Most controllers have `initialLoadPromise` that resolves when the controller finishes its initial loading (e.g., fetching data, initializing state, reading from storage). 

### When to use it
- In the `initialLoadPromise` of another controller that depends on the state of the first controller. 
- In methods a controller that depends on the `initialLoadPromise` of that controller.

### Example:
The networks controller that reads the network list from storage (which is async) exposes an `initialLoadPromise` that resolves when the networks are loaded. Then, the providers controller awaits the networks controller's `initialLoadPromise` in its own `initialLoadPromise` before initializing the providers, ensuring it has the network data available. The networks controller also awaits its own `initialLoadPromise` in its methods that read the network list, to ensure the data is loaded before accessing it.

## IndexedDB persistence

> `src/services/storage/README.md` documents the runtime side of this layer — module map,
> startup order, invariants, and the cost of each operation. This section is the recipe for
> putting a new controller on IDB; read that one to understand what already runs.

Most controllers persist through `StorageController` (`chrome.storage.local` / `AsyncStorage`), which reads and writes a whole key as one blob. Controllers whose data grows without bound, or whose blob is large enough that richJson-stringifying it hurts, can persist in IndexedDB instead — row-per-record where the access pattern allows it, as a single document where it does not. `ActivityController` is the reference implementation.

IDB is **not available everywhere**. The extension/web background calls `openAmbireIdb()` and passes the connection down through `MainController`; on mobile it passes `undefined`.

**Controllers must contain no IDB-specific logic at all** — no adapter construction, no availability branching, no migration code. That lives in a persistence coordinator in `services/storage/`. The controller receives the connection only to hand it to that coordinator — it never calls a method on it:

```ts
this.#persistence = new AccountOpsPersistence({
  storage,
  idb,
  getCache: () => this.#accountsOps,
  onError: ({ message, error }) => this.emitError({ level: 'silent', message, error })
})
```

`AccountOpsPersistence` is the worked example. It picks an adapter in `#pickAdapter`, own the data migration, and degrade rather than throw — so the controller just calls methods.

To add IDB persistence to a controller, follow the recipe in `services/storage/README.md` —
it covers the schema entry, the adapter pair, the coordinator and the startup-window audit.

### Two different things are called "migration"

- **Schema migration** — stores and indexes _inside_ IDB. Declared in `AMBIRE_IDB_SCHEMA` (`services/storage/idbSchema.ts`) and applied by `reconcileSchema()` / `applyMigrations()` in `idbDatabase.ts` during `onupgradeneeded`. `openAmbireIdb()` is awaited before any controller is constructed, so these always complete before the first read.
- **Data migration** — moving a controller's existing payload _out of_ key-value storage _into_ IDB, once. This is `ensureMigrated()` on the backend, and it runs at controller load time.

### Other things to know

- A `StorageController` migration cannot reach a key that already moved to IDB — it would rewrite the dead legacy copy. Use an `idbDatabase.ts` migration handler instead.
- Keep the legacy key as a fallback while the IDB path is new, and record which backend is active (`activityStorageBackend`, written by `#recordActiveBackend`).
- That copy is frozen at migration time. It is a recovery floor, never a source of truth, and decide up front when it gets deleted.
- `isEmpty()` cannot tell "never migrated" from "wiped, then partially repopulated". Accepted, not worth fixing.
- Bulk writes must drop malformed legacy rows with a warning, not throw mid-batch. A partial commit makes `isEmpty()` false and disables the retry forever.
- A `dbVersion` bump is one-way — an older build gets `VersionError` and falls back to key-value. Ship one alone, and land any store you already know you need before release.

## Other rules:
- Never use raw `setInterval`. Always use `RecurringTimeout` from `src/classes/recurringTimeout/recurringTimeout.ts`.
- Long-running background intervals must be declared in `ContinuousUpdatesController`, which orchestrates their lifecycle based on app state and controller events. If you need a new background loop, add an entry to its `#timers` table: the `intervals` per wallet state (`locked`, `background`, `inUse`) and, if needed, the events in `restartOn`, `speedUpOn` or `checkOn`. Don't start, stop or restart a timer from an event listener of its own.
- Never call `this.storage.set()` in parallel. Always await the previous call before making another one.
- When adding or changing a storage migration in `StorageController`, make it safe to re-run (it can get skipped or interrupted and run later on data already in the current shape) - follow the rules in the comment above `#loadMigrations` in `src/controllers/storage/storage.ts`.
- Always use `this.emitError` for error handling in controllers; all emitted errors are reported to Sentry and logged, and non-silent errors are also displayed as toasts in the UI. Public methods must never let errors propagate — use `EmittableError` (thrown inside a `withStatus` wrapper, which auto-emits it) or `try/catch` + `emitError({ level, message, error })` otherwise.
- Public state is serialized and sent to the UI on every update, so it should be minimal and only include what's necessary for the UI. Do not store large data or sensitive data in public state. Use private fields for that and expose only derived non-sensitive data in public state if needed. Large public state (lists, registries, API responses) is re-serialized on every `emitUpdate`, so it slows down every update of the controller. If the UI needs only a subset of it or needs it only conditionally, serve it through a method the UI calls with `dispatchAndWait`.
- NEVER write expensive calculations inside getters.
- NEVER emit updates in getters. Getters should be pure and side-effect free.
- Getter values are not automatically propagated to the UI; call `this.emitUpdate()` to push a new value. A getter that reads another controller's data also needs a subscription to that controller's updates that calls `this.propagateUpdate(...)`, otherwise the UI keeps showing stale data when the underlying data changes.
- If a controller depends on the state of the UI (e.g., which screen it is on), it should subscribe to `this.ui.uiEvent.on`
- When retrying failed background fetches, use a retry counter with a maximum number of attempts (reset on success) and an increasing delay. For periodic polling with retry, use `RecurringTimeout` with adaptive intervals (shorter on failure, longer on success). See `PortfolioController.updateExchangeList()`, `DappsController.#retryFetchAndUpdateInterval`, and `ContractNamesController`'s `retryAfter` timestamps for examples.
- ALWAYS guard async operations that update state with appropriate stale-data checks, such as debounce, unique ID/version checks, or cancellation with `AbortController`, to prevent state corruption from out-of-order or concurrent operations. Examples of these patterns can be found in `SwapAndBridgeController` and `AccountPickerController`.
- ALWAYS Write to storage AFTER updating the in-memory state and emitting updates so the UI updates asap, NEVER before.

## Controller list
ALWAYS update this list when creating a new controller, and provide a one-sentence description of its responsibilities. 

- **MainController** – Orchestrates all controllers, wires their dependencies, and handles top-level actions.
- **EventEmitterRegistryController** – Maintains a registry of active controllers for external state synchronization.
- **EventEmitter** – Base class that all controllers extend; handles state propagation and error emission.
- **ActivityController** – Tracks submitted transactions, monitors their status, and updates portfolio when they finalize.
- **AddressBookController** – Manages user contacts, combining manually added entries with wallet accounts.
- **AccountPickerController** – Handles importing and deriving accounts from seeds, hardware wallets, and external keys.
- **AccountsController** – Stores and manages wallet accounts, their preferences, and on-chain account state.
- **AppDataSyncController** – Exports and imports the wallet's data (accounts and keys, settings, networks, Address Book) between the extension and the mobile app via QR codes, letting each controller merge its own part.
- **AutoLoginController** – Manages SIWE auto-login policies and signatures for dApp sessions.
- **BannerController** – Aggregates in-app notification banners based on account and app state.
- **ContinuousUpdatesController** – Orchestrates periodic background updates for multiple controllers (e.g., portfolio and activity)
- **ContractInfoController** – Fetches and caches function selectors for contracts.
- **ContractNamesController** – Resolves human-readable names for smart-contract addresses via the relayer.
- **DappsController** – Manages dApp connections, sessions, verification status, and the dApp catalog.
- **DebugController** – Toggles per-controller debug logging at runtime (developer tool); persists toggles and hydrates the `debugLogger` module.
- **DomainsController** – Resolves and caches names (and avatars/expiry) for addresses across name services (ENS, Namoshi and more)
- **Erc7730Controller** – Looks up ERC-7730 "clear signing" descriptors in the registry bundled with the app (`consts/erc7730`, refreshed with `npm run humanizer:update:erc7730Registry`) and reads which contract a Safe proxy delegates to; never fetches descriptors.
- **EmailVaultController** – Handles email-based recovery, magic-link flows, and vault secret management.
- **FeatureFlagsController** – Toggles application features at runtime for roll-outs and A/B testing.
- **EstimationController** – Estimates gas, fees, and payment options for smart-account transactions.
- **GasPriceController** – Fetches and formats gas-price recommendations and bundler gas speeds.
- **HintsController** – Owns the portfolio's token/NFT hints (learned assets, to-be-learned assets, custom tokens, token preferences) and their storage; a sub-controller of the PortfolioController.
- **InviteController** – Verifies invite codes against the Relayer and stores the OG status; the gate itself (`verify`/`grantAccess`) is enforced only by the mobile router.
- **LimitOrdersController** – Builds, places and cancels CoW Swap limit orders (each through a transaction, so they work for smart accounts) and lists the selected account's Ambire limit orders.
- **KeystoreController** – Encrypts seeds and private keys under a multi-secret–wrapped main key, manages unlock state, and routes signing to internal or hardware-backed keys.
- **NetworksController** – Manages blockchain networks and their configuration
- **ProvidersController** – Initializes and manages JSON-RPC providers for each configured network.
- **PhishingController** – Maintains and updates a list of phishing domains and addresses to protect users.
- **PortfolioController** – Fetches and caches token balances, DeFi positions, and price data per account.
- **PrivacyPoolsController** – Manages Privacy Pools (0xBow) accounts, at most one per recovery phrase, and their shielded notes: syncs pools (on opening the account, with each portfolio update while a view is open, and once after each deposit, withdrawal or ragequit), reports approved/pending balances and the account's history, and builds deposit, withdrawal (through 0xBow's relayers or Kohaku's paymaster, as the user chooses) and ragequit (public reclaim of a pending deposit) operations.
- **WalletTokenController** – Loads each account's pending $WALLET withdrawals (from the relayer's leave logs, or, when the user opts out, from local and user-entered transactions) and stores them as leave logs.
- **RequestsController** – Handles all requests (e.g., signing, connecting to an app, etc.), which come from the app UI and dApps.
- **SafeController** – Integrates with Safe (Gnosis Safe) multisig wallets for transaction and message fetching.
- **SelectedAccountController** – Tracks the currently selected account - a regular one, or a Privacy Pools one in its place - and derives its data (e.g., portfolio and auto login policies)
- **SignAccountOpController** – Prepares and signs transactions (accountOps); uses `EstimationController` and `GasPriceController` internally
- **SafeOwnerApprovalsController** – A sub-controller of the `SignAccountOpController` of a Safe: prepares, sends and confirms the onchain approvals (`approveHash`) of the Safe transaction by its smart account owners.
- **SignMessageController** – Used to sign offchain messages (e.g., personal_sign, EIP-712) and SIWE messages;
- **StorageController** – Persists and migrates application state across versions.
- **SurveyController** – Fetches and submits in-app survey questions and responses.
- **SwapAndBridgeController** – Manages swap and bridge quotes, routes, and active cross-chain transactions.
- **TransferController** – Builds and validates simple token-transfer transactions.
- **UiController** – Manages UI windows, popups, and view stacks.
- **TokenPricesController** – The only place that requests token prices: from cena, or from the network's RPC alone (`libs/tokenPrices/rpcTokenPrices.ts`) when the user opted out of the price API. Keeps one cache with a fetch time per token, shared by every account and feature, and requests only the tokens missing from it.
- **TransfersScannerController** – Scans blockchain logs for incoming token transfers to user accounts.
- **TransactionManagerController** – Coordinates the transaction flow, delegating to form state and intent controllers
- **TransactionFormState** – Manages the shared transaction form state (amount, tokens, validation)
- **IntentController** – Handles intent-based transaction quotes and cross-chain swap parameters.
- **VerificationController** – Verifies RPC portfolio balances by re-fetching them through the Colibri light client at the same block, and tracks each network's verification status.
