export interface Block {
  id: number;
  name: string;
  name_ar?: string;
  subblock_count: number;
  [key: string]: unknown;
}

export interface SubBlock {
  id: number;
  name: string;
  name_ar?: string;
  block: number;
  block_name: string;
  block_name_ar?: string;
  product_count: number;
  [key: string]: unknown;
}

export interface ProductCategory {
  id: number;
  name: string;
  name_ar?: string;
  parent: number | null;
  parent_name?: string | null;
  parent_name_ar?: string | null;
  product_count: number;
  subcategory_count?: number;
  [key: string]: unknown;
}

export interface Product {
  id: number;
  name: string;
  name_ar?: string;
  reference: string;
  image: string | null;
  coordinate: number;
  summary?: string;
  summary_ar?: string;
  description: string;
  description_ar?: string;
  note: string;
  note_ar?: string;
  quantity: number;
  price: string;
  subblock: number;
  subblock_name: string;
  subblock_name_ar?: string;
  block_name: string;
  block_name_ar?: string;
  category: number | null;
  category_name?: string | null;
  category_name_ar?: string | null;
  subcategory: number | null;
  subcategory_name?: string | null;
  subcategory_name_ar?: string | null;
  [key: string]: unknown;
}

export interface ApiPage<T> {
  items: T[];
  count: number;
  next: string | null;
  previous: string | null;
}

export interface ProductPayload {
  name: string;
  name_ar?: string;
  reference: string;
  coordinate: number;
  description: string;
  description_ar?: string;
  note: string;
  note_ar?: string;
  price: string;
  subblock: number;
  category?: number | null;
  subcategory?: number | null;
  image?: File;
}
