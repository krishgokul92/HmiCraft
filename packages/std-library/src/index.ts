/** @hmicraft/std-library: standard components, standard tokens and project templates (07 § 7.2, § 7.13). */
export {
  STD_COMPONENTS,
  STD_COMPONENT_DIR,
  stdComponentFiles,
  type StdComponent,
  type StdFile,
} from './components';
export { STD_THEMES, stdTokens, stdTokensDocument } from './tokens';
export { STD_FONT_PATH, stdFontMeta } from './fonts';
export {
  LIBRARY_CARS,
  LIBRARY_MODELS,
  LIBRARY_SCENES,
  type LibraryCar,
  type LibraryModel,
  type LibraryModelId,
  type LibraryScene,
} from './library';
export {
  PROJECT_GITIGNORE,
  STARTER_GROUPS,
  TEMPLATES,
  getTemplate,
  templateFiles,
  type EmptyTemplateId,
  type LessonId,
  type StarterGroup,
  type StarterId,
  type Template,
  type TemplateDevice,
  type TemplateFile,
  type TemplateId,
} from './templates';
export type { JsonObject, JsonValue } from './json';
