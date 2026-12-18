import { TypesApi, type AbstractClass, type Property } from '@alfresco/js-api';
import { getApi, httpStatus } from './client';

export type { Property as PropertyDefinition };

/** A peer association of the content model (child associations are left out). */
export interface AssociationDefinition {
  id: string;
  /** '' when the model has none. */
  title: string;
  /** The class each target is (or a subtype of it), e.g. `cm:content` or `cm:person`. */
  targetClass: string;
  /** More than one target (1..many), else at most one. */
  isMany: boolean;
  isProtected: boolean;
}

/**
 * A type or aspect of the content model as `GET /types/{id}` and `GET /aspects/{id}` describe it
 * (checked on ACS 26.1): `properties` and `associations` include the inherited ones, titles follow Accept-Language.
 */
export interface ClassDefinition {
  id: string;
  title: string;
  parentId: string | null;
  properties: Property[];
  /** Aspects every node of the type has (inherited ones included); the repository keeps them. */
  mandatoryAspects: string[];
  associations: AssociationDefinition[];
}

/** The type or aspect, or null when the repository does not know it (404). */
export async function getClassDefinition(kind: 'type' | 'aspect', id: string): Promise<ClassDefinition | null> {
  try {
    // js-api's getType and getAspect take no `include`.
    const res = await new TypesApi(getApi()).get<{ entry: AbstractClass }>({
      path: `/${kind}s/{id}`, pathParams: { id }, queryParams: { include: 'associations' },
    });
    const { title, parentId, properties, mandatoryAspects, associations } = res.entry;
    return {
      id, title: title ?? '', parentId: parentId ?? null, properties: properties ?? [], mandatoryAspects: mandatoryAspects ?? [],
      associations: (associations ?? []).filter((a) => !a.isChild).map((a) => ({
        id: a.id, title: a.title ?? '', targetClass: a.target?.cls ?? '', isMany: a.target?.isMany ?? true, isProtected: !!a.isProtected,
      })),
    };
  } catch (error) {
    if (httpStatus(error) === 404) return null;
    throw error;
  }
}
