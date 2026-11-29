import { expect, it } from 'vitest';
import { furnitureCatalog, getCatalogItem } from '../src/lib/utils/furnitureCatalog';
import { chineseFurnitureNames, furnitureName, portugueseFurnitureNames } from '../src/lib/i18n/furnitureNames';
import { undoMessage } from '../src/lib/i18n/undoMessages';

it('covers every built-in and import-preview ID without changing catalog data', () => {
  const before = JSON.stringify(furnitureCatalog);
  const ids = [...furnitureCatalog.map(item => item.id), 'imported_object', 'stairs'];
  expect(Object.keys(portugueseFurnitureNames).sort()).toEqual(ids.sort());
  expect(Object.keys(chineseFurnitureNames).sort()).toEqual(ids.sort());
  for (const id of ids) {
    expect(furnitureName(id, 'en')).toBe(getCatalogItem(id)!.name);
    expect(furnitureName(id, 'pt').trim()).not.toBe('');
    expect(furnitureName(id, 'zh').trim()).not.toBe('');
  }
  expect(furnitureName('sink_k', 'pt')).toBe('Pia de cozinha');
  expect(furnitureName('sink_b', 'pt')).toBe('Pia de banheiro');
  expect(furnitureName('sink_k', 'zh')).toBe('厨房水槽');
  expect(furnitureName('sink_b', 'zh')).toBe('卫生间水槽');
  expect(furnitureName('sofa', 'zh')).toBe('沙发');
  expect(undoMessage('Added sofa', 'pt')).toBe('Item adicionado: Sofá');
  expect(undoMessage('Added sofa', 'en')).toBe('Added sofa');
  expect(undoMessage('Added sofa', 'zh')).toBe('已添加沙发');
  expect(furnitureName('custom {private}', 'pt')).toBe('custom {private}');
  expect(furnitureName('custom {private}', 'zh')).toBe('custom {private}');
  expect(undoMessage('Added custom {private}', 'pt')).toBe('Added custom {private}');
  expect(undoMessage('Added custom {private}', 'zh')).toBe('Added custom {private}');
  expect(JSON.stringify(furnitureCatalog)).toBe(before);
});
