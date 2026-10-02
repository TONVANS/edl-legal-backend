import { CreateCategoryDto } from './create-category.dto';

/** Sub-types share the category shape: `{ code, name, description? }`. */
export class CreateDocumentTypeDto extends CreateCategoryDto {}
