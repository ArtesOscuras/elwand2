import type { Entity } from '../types';

export function propValue(entity: Entity, label: string): string {
  const value = entity.props.find((prop) => prop.label === label)?.value ?? '';
  return value === '—' ? '' : value;
}

export function isDomain(entity: Entity): boolean {
  return entity.kind === 'domain' || entity.kind === 'subdomain';
}

export function rootDomainFor(entity: Entity, entities: Entity[]): Entity | undefined {
  if (entity.kind === 'domain') return entity;
  const parent = entity.parentId
    ? entities.find((item) => item.id === entity.parentId)
    : undefined;
  if (parent) return parent;
  const parentName = propValue(entity, 'Parent').toLowerCase();
  if (!parentName) return undefined;
  return entities.find(
    (item) => item.kind === 'domain' && item.name.toLowerCase() === parentName,
  );
}

export function machinesForDomain(
  domain: Entity,
  root: Entity | undefined,
  entities: Entity[],
): Entity[] {
  const isSubdomain = domain.kind === 'subdomain';
  // A subdomain must not inherit every machine of its root domain: Cloudflare
  // and similar CDNs resolve different subdomains (or the root over time) to
  // different edge IPs, which would show unrelated machines.
  const names = new Set(
    [domain.name, isSubdomain ? '' : root?.name]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLowerCase()),
  );
  const hostDomain = isSubdomain
    ? entities.find(
        (item) =>
          item.kind === 'domain' &&
          item.name.toLowerCase() === domain.name.toLowerCase(),
      )
    : undefined;
  const relatedIds = new Set([domain.id]);
  const domainIp = isSubdomain ? propValue(domain, 'IP') : '';
  return entities
    .filter((entity) => entity.kind === 'machine')
    .filter((machine) => {
      const machineDomain = propValue(machine, 'Domain').toLowerCase();
      if (machineDomain && names.has(machineDomain)) return true;
      if (machine.relations.some((relation) => relatedIds.has(relation.id))) {
        return true;
      }
      if (domain.relations.some((relation) => relation.id === machine.id)) {
        return true;
      }
      if (isSubdomain) {
        if (domainIp) return propValue(machine, 'IP') === domainIp;
        return Boolean(
          hostDomain?.relations.some(
            (relation) => relation.id === machine.id,
          ),
        );
      }
      if (root?.relations.some((relation) => relation.id === machine.id)) {
        return true;
      }
      return false;
    })
    .sort((left, right) => {
      const leftId = Number(propValue(left, 'Machine ID'));
      const rightId = Number(propValue(right, 'Machine ID'));
      if (Number.isFinite(leftId) && Number.isFinite(rightId)) return leftId - rightId;
      return left.name.localeCompare(right.name);
    });
}

export function subdomainsForDomain(domain: Entity, entities: Entity[]): Entity[] {
  if (domain.kind !== 'domain') return [];
  return entities
    .filter((entity) => entity.kind === 'subdomain' && entity.parentId === domain.id)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function hostDomainFor(
  entity: Entity,
  entities: Entity[],
): Entity | undefined {
  if (entity.kind !== 'subdomain') return undefined;
  return entities.find(
    (item) =>
      item.kind === 'domain' &&
      item.name.toLowerCase() === entity.name.toLowerCase(),
  );
}

export function servicesForDomain(domain: Entity, entities: Entity[]): Entity[] {
  const hostDomain = hostDomainFor(domain, entities);
  const parents = new Set(
    [domain.id, hostDomain?.id].filter((id): id is string => Boolean(id)),
  );
  return entities
    .filter(
      (entity) =>
        entity.kind === 'service' &&
        entity.parentId &&
        parents.has(entity.parentId),
    )
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
}

export function directoriesForServices(services: Entity[], entities: Entity[]): Entity[] {
  const ids = new Set(services.map((service) => service.id));
  return entities.filter(
    (entity) => entity.kind === 'directory' && entity.parentId && ids.has(entity.parentId),
  );
}

/**
 * A root domain that also exists as a subdomain of another domain is only a
 * duplicate inventory artifact: it is the same host registered twice.
 */
export function hiddenRootDomainIds(entities: Entity[]): Set<string> {
  const subdomainNames = new Set(
    entities
      .filter((entity) => entity.kind === 'subdomain')
      .map((entity) => entity.name.toLowerCase()),
  );
  return new Set(
    entities
      .filter(
        (entity) =>
          entity.kind === 'domain' &&
          subdomainNames.has(entity.name.toLowerCase()),
      )
      .map((entity) => entity.id),
  );
}

export function visibleRootDomains(entities: Entity[]): Entity[] {
  const hidden = hiddenRootDomainIds(entities);
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  return entities
    .filter((entity) => {
      if (entity.kind !== 'domain' || hidden.has(entity.id)) return false;
      if (!entity.parentId) return true;
      const parent = byId.get(entity.parentId);
      return !parent || (parent.kind !== 'domain' && parent.kind !== 'subdomain');
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * When a domain entity is only the hidden duplicate of a subdomain, present
 * the subdomain instead. Used when navigating back from a service.
 */
export function publicHostFor(entity: Entity, entities: Entity[]): Entity {
  if (entity.kind !== 'domain') return entity;
  return (
    entities.find(
      (item) =>
        item.kind === 'subdomain' &&
        item.name.toLowerCase() === entity.name.toLowerCase(),
    ) ?? entity
  );
}
