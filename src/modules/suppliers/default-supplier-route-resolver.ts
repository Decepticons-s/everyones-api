import type { DatabaseClient } from '@/modules/database/postgres'

import { createSupplierRepository, type RoutableSupplierAccount } from '@/modules/suppliers/supplier-repository'

export type DefaultSupplierRouteResolverInput = Readonly<{
  tier: string
}>

export type DefaultSupplierRouteResolutionResult = RoutableSupplierAccount

export async function resolveDefaultSupplierRoute(
  client: DatabaseClient,
  input: DefaultSupplierRouteResolverInput,
): Promise<DefaultSupplierRouteResolutionResult | null> {
  const supplierRepository = createSupplierRepository(client)

  return await supplierRepository.findOneRoutableSupplierAccountForTier(input.tier)
}
