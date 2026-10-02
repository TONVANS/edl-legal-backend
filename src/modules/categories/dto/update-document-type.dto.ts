import { UpdateCategoryDto } from './update-category.dto';

/** Moving a type to another category is not allowed (`categoryId` is rejected). */
export class UpdateDocumentTypeDto extends UpdateCategoryDto {}
