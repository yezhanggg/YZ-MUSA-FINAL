// Rules lane (D7): live checks, starter templates and the lot link. The shell loads this folder by file name
// (ui/lanes.ts); everything it needs is re-exported here.
export { runChecks, checkCounts, checksFor, swingSectors, ftInText, LIMITS, type CheckOptions } from './checks';
export {
  TEMPLATES,
  TEMPLATE_IDS,
  applyTemplate,
  buildTemplate,
  pickTemplate,
  templateFits,
  templatesFor,
  templateTrace,
  type TemplateId,
  type TemplateInfo,
  type TemplateOptions,
} from './templates';
export { checkFootprint, docFromLot, footprintFromLot, lotFit, lotLimits, unitFor, withDefaultOpenings, type DocFromLotOptions, type FootprintCheck, type LotFit, type LotUnit } from './lotLink';
export { floorAreaM2, floorAreasM2, headroomAt, levelCount, ridgeM, roofRiseM, wallTopM, pitchForRise, KNEE_M } from './shell';
export { roleOf, lookupOf, type CatalogLike, type Role } from './roles';
