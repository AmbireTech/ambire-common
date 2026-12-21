import { ControllerInterface } from './controller'

// The network types live apart from the controller, so the network list can be used without it
export * from './networkConfig'

export type INetworksController = ControllerInterface<
  InstanceType<typeof import('../controllers/networks/networks').NetworksController>
>
