-- One-off: rename the menu category "Snacks" to "Appetizer" for ONE café.
--
-- >>> PLACEHOLDER: replace every __CAFE_SLUG__ below with the café's slug (e.g. counter-cafe). <<<
-- Left as is, it matches no café and changes nothing.
--
-- Safe to re-run: each statement only touches rows that still say "Snacks", so a second run changes 0 rows.
-- D1 does not accept BEGIN/COMMIT in a file; wrangler sends the whole file as one batch instead.
--
-- Two places store a category name:
--   menu_items.category         - every item in the category
--   loyalty_settings.categories - JSON list of categories that earn stamps (empty = all earn); if
--                                 it says "Snacks" and isn't renamed, Appetizer items stop earning.
-- order_items has no category (it joins menu_items), so past orders follow automatically.

-- 1. Preview: what would change.
SELECT 'menu_items' AS place, m.id, m.name, m.category AS now
  FROM menu_items m
 WHERE m.cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__')
   AND m.category = 'Snacks'
UNION ALL
SELECT 'loyalty_settings', l.cafe_id, 'stamp categories', l.categories
  FROM loyalty_settings l
 WHERE l.cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__')
   AND json_valid(l.categories)
   AND EXISTS (SELECT 1 FROM json_each(l.categories) WHERE value = 'Snacks');

-- 2. The menu items.
UPDATE menu_items
   SET category = 'Appetizer'
 WHERE cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__')
   AND category = 'Snacks';

-- 3. The loyalty stamp categories: swap "Snacks" for "Appetizer" in place, keeping the order and
--    not listing "Appetizer" twice if it was already there.
UPDATE loyalty_settings
   SET categories = (
         SELECT json_group_array(v) FROM (
           SELECT CASE WHEN value = 'Snacks' THEN 'Appetizer' ELSE value END AS v, MIN(key) AS k
             FROM json_each(loyalty_settings.categories)
            GROUP BY v
            ORDER BY k
         )
       )
 WHERE cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__')
   AND json_valid(categories)
   AND EXISTS (SELECT 1 FROM json_each(loyalty_settings.categories) WHERE value = 'Snacks');

-- 4. After: should list the renamed items and stamp categories.
SELECT 'menu_items' AS place, COUNT(*) AS appetizer_items
  FROM menu_items
 WHERE cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__') AND category = 'Appetizer'
UNION ALL
SELECT 'loyalty_settings', categories
  FROM loyalty_settings
 WHERE cafe_id = (SELECT id FROM cafes WHERE slug = '__CAFE_SLUG__');
