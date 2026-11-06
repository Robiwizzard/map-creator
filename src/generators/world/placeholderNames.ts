// Not ported. Placeholder namer until ticket 54: Azgaar's name bases and culture lists are not used
// (license unchecked, spec section 8).

export const burgName = (id: number): string => `Burg ${id}`;
export const stateName = (id: number): string => `State ${id}`;
export const provinceName = (id: number): string => `Province ${id}`;
export const cultureName = (id: number): string => `Culture ${id}`;
export const waterName = (type: 'ocean' | 'lake', id: number): string =>
  type === 'ocean' ? `Ocean ${id}` : `Lake ${id}`;
