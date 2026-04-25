export type SupportedSupplierProvider = 'openai'

export type StartConnectionRequest = Readonly<{
  supplierUserId: string
  provider: SupportedSupplierProvider
}>

export type StartConnectionResult = Readonly<
  | {
      status: 'unavailable'
      reason: 'supplier_connector_not_configured'
    }
>

export type SupplierConnector = Readonly<{
  startConnection: (request: StartConnectionRequest) => Promise<StartConnectionResult>
}>
