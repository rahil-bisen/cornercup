import { Suspense, lazy, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, cafePath, cafeSlug } from "../lib/api.js";
import { cafeName, isCafeNotFound, useCafeTitle, useSiteConfigState } from "../lib/config.js";
import CafeNotFound from "../components/CafeNotFound.jsx";
import { isCurrentScope, menuScope } from "../lib/menuScope.js";
import { loadMenu } from "../lib/menuData.js";
import { initialMenu } from "../lib/bootData.js";
import { placeholderInitial, resolveItemImage } from "../lib/menuImages.js";
import { filterMenu, nonVegFilterUseful, searchUseful, vegFilterUseful } from "../lib/menuFilter.js";
import DietMark from "../components/DietMark.jsx";
import { money } from "../lib/money.js";
import { checkoutPaymentMethod, gatewayEnabled, paymentTestMode } from "../lib/payments.js";
import { AnimatePresence, m, useReducedMotionConfig } from "motion/react";
import { SNAPPY, SPRING, useEnter, useMotionReady } from "../lib/motionRoot.jsx";
import Roll from "../components/motion/Roll.jsx";
import {
  abandonPendingCheckout,
  checkoutAction,
  checkoutStorageKey,
  clearCheckout,
  openCheckout,
  readCheckout,
} from "../lib/checkout.js";
import { flyToCart } from "../lib/flyToCart.js";
import { isLite } from "../lib/lite.js";
import CoffeeCartBar from "../components/CoffeeCartBar.jsx";
import { PoweredBy } from "../components/SiteFooter.jsx";
import { MAX_QTY, addIfAllowed, addToCart, canAdd, itemGroups, lineKey, migrateCart, replaceLine, resolveLines, setLineQty } from "../lib/cartLines.js";
import UsualCard from "../components/UsualCard.jsx";
import { cleanMobile, readSavedPhone, savePhone } from "../lib/upiPoll.js";
import { CartLoyalty, HowItWorks, StampCard, loyaltyCartLines } from "../components/Loyalty.jsx";
import { clearActiveOrder, comebackDecision, readActiveOrder, writeActiveOrder } from "../lib/activeOrder.js";
import { LOCATION_REASON, forgetGuestLocation, guestLocation, locationCheckApplies } from "../lib/guestLocation.js";
import { orderLabel } from "../lib/orderNumber.js";

export default function Menu() {
  const { tableId: routeTable } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  // "Add something else" opens the menu attached to the guest's open order (remembered on this device):
  // the cart then joins that order and keeps its number. The guest can detach and order separately.
  const [adding, setAdding] = useState(() => {
    const entry = readActiveOrder(cafeSlug());
    return entry && location.state && location.state.addTo === entry.orderId ? entry : null;
  });
  const addingLabel = adding ? orderLabel({ id: adding.orderId, queueNo: adding.queueNo }) : "";
  const queryTable = search.get("table");
  const linkTable = routeTable || queryTable;
  const cafeKey = cafeSlug() || "cafe";
  // The guest's open order at this café (remembered on this device), shown as a bar so pressing back
  // or re-scanning the QR never makes it look lost. Polled every 15 s while the tab is visible.
  const [comeback, setComeback] = useState(null);
  useEffect(() => {
    const entry = readActiveOrder(cafeSlug());
    if (!entry) return undefined;
    let cancelled = false;
    let timer = null;
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const run = () =>
      api(`/api/orders/${encodeURIComponent(entry.orderId)}`, { headers: { "x-order-token": entry.trackToken } })
        .then((payload) => ({ order: payload.order }), (error) => ({ error }))
        .then((result) => {
          if (cancelled) return;
          const { show, clear } = comebackDecision(result);
          if (clear) {
            clearActiveOrder(cafeSlug(), entry.orderId);
            stop();
            cancelled = true;
          }
          // No answer keeps whatever was last shown; an answer replaces it.
          if (result.order || clear) setComeback(show ? { entry, order: result.order } : null);
        });
    const start = () => {
      if (timer === null && !cancelled) timer = setInterval(run, 15 * 1000);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (!cancelled) run();
        start();
      } else stop();
    };
    run();
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cafeKey]);
  // Hidden while the "Adding to Order" banner already names the same order.
  const showComeback = Boolean(comeback) && !(adding && adding.orderId === comeback.entry.orderId);
  // Where the cart goes: the order "Add something else" attached, else the open order from the bar.
  const joinTarget = adding || (comeback ? { ...comeback.entry, queueNo: comeback.order.queueNo } : null);
  const joinLabel = joinTarget ? orderLabel({ id: joinTarget.orderId, queueNo: joinTarget.queueNo }) : "";
  const { config, error: configError, retry: retryConfig } = useSiteConfigState();
  const cafe = cafeName(config);
  useCafeTitle(config, "Menu", isCafeNotFound(configError));
  // Set by the café (SERVICE_MODE=counter): no table to scan, the guest gets a pickup number instead.
  const counterService = Boolean(config && config.service && config.service.mode === "counter");
  // Tables are remembered per café: two outlets sharing a browser must never borrow each other's table.
  const tableStorageKey = `cafe_table:${cafeKey}`;
  // The QR code carries the table in the path; ?table=N is accepted too. Either way it is kept for
  // the session, so a refresh or a detour to a policy page doesn't lose the table before checkout.
  // Only the URL is trusted up front — a remembered table is restored after the service mode is known.
  const [tableId, setTableId] = useState(() => (linkTable ? String(linkTable) : ""));
  // The table this order is for. Always empty in a counter café: a table QR printed before the café
  // switched to pickup still opens /t/<n>, and the server rejects a tableId for a counter café, so such a
  // visit becomes a plain pickup order (no table in the menu request, the checkout, the cart or the link).
  const activeTable = counterService ? "" : tableId;
  // A menu or table list is tagged with what it was fetched for, so one café's answer can never be
  // rendered under another café's header — not even in the frame before the new request lands.
  // The menu the Worker embedded in the page, or this phone's saved copy, shows straight away; the
  // request below then refreshes it.
  const [menuState, setMenuState] = useState(() => {
    const path = activeTable ? `/api/menu?table=${encodeURIComponent(activeTable)}` : counterService ? "/api/menu" : "";
    const held = path ? initialMenu(cafeSlug() || "", path) : null;
    return held ? { scope: menuScope({ cafeKey, tableId: activeTable, counterService }), data: held } : { scope: null, data: null };
  });
  const [tablesState, setTablesState] = useState({ scope: null, rows: [] });
  const [error, setError] = useState("");
  // Each failed resource gets its own message and its own retry counter, so a retry re-runs exactly one
  // request. Neither counter is ever bumped on a timer: only the guest's click moves them.
  const [tablesError, setTablesError] = useState("");
  const [tablesAttempt, setTablesAttempt] = useState(0);
  const [menuAttempt, setMenuAttempt] = useState(0);
  // The basket key follows the table, or "takeaway" for a counter-service café, so the two flows
  // can share a browser without mixing their carts.
  const cartKey = `cart:${cafeKey}:${activeTable ? `table-${activeTable}` : "takeaway"}`;
  // Every key keeps its own basket, and writes go back to the key they were read from, so a table or
  // café change can neither copy one basket into another nor clear the one left behind.
  const [carts, setCarts] = useState(() => ({ [cartKey]: readCart(cartKey) }));
  const cart = carts[cartKey] !== undefined ? carts[cartKey] : readCart(cartKey);
  const setCart = (update) =>
    setCarts((current) => {
      const base = current[cartKey] !== undefined ? current[cartKey] : readCart(cartKey);
      return { ...current, [cartKey]: typeof update === "function" ? update(base) : update };
    });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [note, setNote] = useState("");
  // A note per cart line ("less sugar"), keyed by line key (a plain item's key is its id, as before).
  // Only lines still in the cart are sent.
  const [itemNotes, setItemNotes] = useState({});
  const setItemNote = (itemId, value) =>
    setItemNotes((current) => {
      const next = { ...current };
      if (value) next[itemId] = value;
      else delete next[itemId];
      return next;
    });
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState("");
  const [resolvedOrder, setResolvedOrder] = useState(null);
  const [brokenImages, setBrokenImages] = useState(() => new Set());
  const markImageBroken = (src) => {
    if (!src) return;
    setBrokenImages((prev) => {
      if (prev.has(src)) return prev;
      const next = new Set(prev);
      next.add(src);
      return next;
    });
  };
  const resolveMenuImage = (item, category) => resolveItemImage(item, category, brokenImages);

  // The tracking token rides in the URL fragment: it is never sent to the server in a request line,
  // never reaches an access log, and browsers strip it from any Referer.
  function orderLink(order, token, table) {
    const path = cafePath(table ? `/t/${table}/order/${order.id}` : `/order/${order.id}`);
    return token ? `${path}#t=${encodeURIComponent(token)}` : path;
  }
  // In-app navigation to another café must not carry the previous café's table along. This is adjusted
  // during render rather than in an effect on purpose: an effect runs after the commit, which leaves one
  // render in which the new café is asked for the previous café's table — and the server answers an
  // unknown table with a 404, so the guest would see "we couldn't find that table" flash before the real
  // menu arrived. React re-runs the render before committing, so no request is ever made for that pass.
  const [tableCafe, setTableCafe] = useState(cafeKey);
  // Which section the guest is looking at, so the category rail can say where they are. It is only
  // ever moved by scrolling or by tapping a chip — never by a timer — and it resets with the café.
  const [activeCategory, setActiveCategory] = useState("");
  if (tableCafe !== cafeKey) {
    setTableCafe(cafeKey);
    setTableId(linkTable ? String(linkTable) : "");
    setTablesError("");
    setError("");
    setActiveCategory("");
  }

  // Everything a menu request depends on, as one value. It is the effect's dependency, so changing
  // café refetches even when the table number and the service mode stay identical.
  const menuScopeKey = menuScope({ cafeKey, tableId: activeTable, counterService });
  const data = isCurrentScope(menuState.scope, menuScopeKey) ? menuState.data : null;
  const shownMenu = useRef(null);
  shownMenu.current = data;
  const tables = isCurrentScope(tablesState.scope, cafeKey) ? tablesState.rows : [];
  // A café that exists but has not added any items yet. Without this the page rendered its header over
  // an empty body, which reads as broken rather than "not ready".
  const menuEmpty = Boolean(data && !data.categories.some((category) => category.items.length > 0));
  // "Veg" is offered only when the menu marks diets and has something that is not veg.
  const [vegOnly, setVegOnly] = useState(false);
  const showVegFilter = Boolean(data && vegFilterUseful(data.categories));
  // "Non-veg" is its mirror; the two switch each other off, since both on would show nothing.
  const [nonVegOnly, setNonVegOnly] = useState(false);
  const showNonVegFilter = Boolean(data && nonVegFilterUseful(data.categories));
  // Search appears once the menu is long enough to need it (more than 15 items).
  const [query, setQuery] = useState("");
  // The list filters 120 ms after the last keystroke, so typing never re-lays out the menu per letter.
  // Clearing applies at once.
  const [searchTerm, setSearchTerm] = useState("");
  useEffect(() => {
    if (!query) {
      setSearchTerm("");
      return undefined;
    }
    const timer = setTimeout(() => setSearchTerm(query), 120);
    return () => clearTimeout(timer);
  }, [query]);
  const showSearch = Boolean(data && searchUseful(data.categories));
  const activeQuery = showSearch ? searchTerm : "";
  const visibleCategories = useMemo(
    () =>
      data
        ? filterMenu(data.categories, { vegOnly: showVegFilter && vegOnly, nonVegOnly: showNonVegFilter && nonVegOnly, query: activeQuery })
        : [],
    [data, vegOnly, showVegFilter, nonVegOnly, showNonVegFilter, activeQuery]
  );
  const visibleCount = visibleCategories.reduce((count, category) => count + category.items.length, 0);
  const filtering = Boolean(activeQuery.trim()) || (showVegFilter && vegOnly) || (showNonVegFilter && nonVegOnly);
  const clearFilters = () => {
    setQuery("");
    setVegOnly(false);
    setNonVegOnly(false);
  };

  // A table in the URL is the guest's explicit choice, so it beats anything remembered, and it is
  // remembered for this café only. A counter café has no tables, so it stores nothing.
  useEffect(() => {
    if (!linkTable) return;
    setTableId(String(linkTable));
    if (!counterService) sessionStorage.setItem(tableStorageKey, String(linkTable));
  }, [linkTable, counterService, tableStorageKey]);

  // The remembered table is restored only once the café's service mode is known: restoring it before
  // that is how a table from one café could hijack another café's menu.
  useEffect(() => {
    if (!config) return;
    if (counterService) {
      sessionStorage.removeItem(tableStorageKey);
      setTableId(linkTable ? String(linkTable) : "");
      return;
    }
    if (linkTable) return;
    const stored = sessionStorage.getItem(tableStorageKey);
    if (stored) setTableId((current) => current || stored);
  }, [config, counterService, linkTable, tableStorageKey]);

  // Keys written by older builds are unscoped, so there is no telling which café they belong to.
  // They are dropped instead of trusted, or one café's table would follow a guest into the next.
  useEffect(() => {
    sessionStorage.removeItem("cafe_table");
  }, []);

  // Only needed when the guest arrived without a table, so the picker has something to show. It waits
  // for the café's settings to settle first: until the service mode is known, a counter café would be
  // asked for a table list it does not have, and that answer could only ever be thrown away. Waiting
  // costs nothing visible, because the picker itself cannot be rendered before the mode is known.
  useEffect(() => {
    if (!config && !configError) return undefined;
    if (tableId || counterService) return undefined;
    let alive = true;
    setTablesError("");
    api("/api/tables")
      .then((payload) => {
        if (alive) setTablesState({ scope: cafeKey, rows: payload.tables || [] });
      })
      .catch((err) => {
        // A list that never arrives must not keep posing as "still loading", and a request we dropped
        // ourselves is not a failure worth showing.
        if (alive && !(err && err.canceled)) setTablesError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [tableId, counterService, cafeKey, tablesAttempt, config, configError]);

  const pickTable = (id) => {
    if (!counterService) sessionStorage.setItem(tableStorageKey, String(id));
    setTableId(String(id));
    navigate(cafePath(`/t/${id}`));
  };

  // Waits for the café's settings, like the table list above: until the service mode is known, a counter
  // café opened through an old table link would be asked for that table, which it may not have.
  const configSettled = Boolean(config || configError);
  useEffect(() => {
    if (!configSettled) return undefined;
    if (!activeTable && !counterService) return undefined;
    let alive = true;
    setError("");
    loadMenu(activeTable ? `/api/menu?table=${encodeURIComponent(activeTable)}` : "/api/menu", { fresh: menuAttempt > 0 })
      .then((payload) => {
        if (alive) setMenuState({ scope: menuScopeKey, data: payload });
      })
      .catch((err) => {
        if (!alive || (err && err.canceled)) return;
        // A menu already on screen (embedded or saved) stays when a background refresh fails, unless
        // the table or café is gone. Checkout re-checks prices and stock either way.
        if (shownMenu.current && err.status !== 404) return;
        setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [menuScopeKey, menuAttempt, configSettled]);

  // Scroll-spy for the category rail, with IntersectionObserver (no scroll listener). The current section
  // is the first one crossing a band just under the sticky rail; at the very end of the page the last
  // section wins, since a short last section may never reach the band. While a tapped chip's smooth
  // scroll is under way the spy holds still, so the pill goes straight to the tapped category.
  const spyPausedUntil = useRef(0);
  const menuEnd = useRef(null);
  useEffect(() => {
    if (!data) return undefined;
    const names = visibleCategories.map((category) => category.name);
    setActiveCategory((previous) => (names.includes(previous) ? previous : names[0] || ""));
    if (typeof IntersectionObserver !== "function") return undefined;
    const inBand = new Set();
    let atEnd = false;
    const pick = () => {
      if (Date.now() < spyPausedUntil.current) return;
      let current = atEnd ? names[names.length - 1] : names.find((name) => inBand.has(name));
      // Back at the top, above the first section: that one is current.
      const first = !current && names.length ? document.getElementById(sectionId(names[0])) : null;
      if (first && first.getBoundingClientRect().top > top) current = names[0];
      if (current) setActiveCategory((previous) => (previous === current ? previous : current));
    };
    const rail = document.querySelector(".category-nav-wrap");
    const top = Math.round((rail ? rail.getBoundingClientRect().height : 60) + 12);
    const spy = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) inBand.add(entry.target.dataset.category);
          else inBand.delete(entry.target.dataset.category);
        });
        pick();
      },
      { rootMargin: `-${top}px 0px -55% 0px` }
    );
    const end = new IntersectionObserver(([entry]) => {
      atEnd = entry.isIntersecting;
      pick();
    });
    names.forEach((name) => {
      const section = document.getElementById(sectionId(name));
      if (section) spy.observe(section);
    });
    if (menuEnd.current) end.observe(menuEnd.current);
    return () => {
      spy.disconnect();
      end.disconnect();
    };
  }, [data, visibleCategories]);

  // The rail scrolls sideways, so the highlighted category can sit off-screen ("Desserts" while the
  // guest reads desserts). Bring it into view whenever it changes, centred, and only when it is not
  // already fully visible, so the rail does not twitch on every small scroll.
  const categoryRail = useRef(null);
  useEffect(() => {
    const rail = categoryRail.current;
    if (!rail || !activeCategory) return;
    const pill = [...rail.querySelectorAll("button")].find((button) => button.textContent === activeCategory);
    if (!pill || typeof rail.scrollBy !== "function") return;
    const railBox = rail.getBoundingClientRect();
    const pillBox = pill.getBoundingClientRect();
    if (pillBox.left >= railBox.left + 8 && pillBox.right <= railBox.right - 8) return;
    const reduceMotion =
      isLite() || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    rail.scrollBy({
      left: pillBox.left - railBox.left - (railBox.width - pillBox.width) / 2,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeCategory]);

  useEffect(() => {
    if (carts[cartKey] === undefined) return;
    localStorage.setItem(cartKey, JSON.stringify(carts[cartKey]));
  }, [carts, cartKey]);

  useEffect(() => {
    document.body.classList.toggle("sheet-open", sheetOpen);
    return () => document.body.classList.remove("sheet-open");
  }, [sheetOpen]);

  const itemsById = useMemo(() => {
    const map = new Map();
    (data ? data.categories : []).forEach((category) => {
      category.items.forEach((item) => map.set(item.id, { ...item, category: category.name }));
    });
    return map;
  }, [data]);
  const groupsById = useMemo(() => new Map(((data && data.optionGroups) || []).map((group) => [group.id, group])), [data]);

  const lines = useMemo(() => resolveLines(cart, itemsById, groupsById), [cart, itemsById, groupsById]);
  // A card shows how many of its item are in the cart, across every variation.
  const qtyByItem = useMemo(() => {
    const map = new Map();
    for (const line of lines) map.set(line.item.id, (map.get(line.item.id) || 0) + line.qty);
    return map;
  }, [lines]);

  // The customise sheet: { item, editKey (a cart line being changed) or null, initial choice }.
  const [customising, setCustomising] = useState(null);
  const [reopenCart, setReopenCart] = useState(false);

  const itemCount = lines.reduce((sum, line) => sum + line.qty, 0);
  // The order page is the next screen once the cart has something (or an order is open): fetch its code
  // then, so it never competes with the menu's own first load, and placing an order never waits on it.
  const wantsOrderPage = itemCount > 0 || showComeback;
  useEffect(() => {
    if (wantsOrderPage) import("./OrderStatus.jsx").catch(() => {});
  }, [wantsOrderPage]);
  // The sheet (and its animation code) downloads with the first item added, well before it can be
  // opened, and then stays mounted so it can slide closed.
  const sheetUsed = useRef(false);
  if (itemCount > 0 || sheetOpen) sheetUsed.current = true;
  const total = lines.reduce((sum, line) => sum + line.unitCents * line.qty, 0);

  // Stamp card and offers. The number saved for UPI payments on this device is the member's number;
  // without one, a counter order can add it in the cart. The server re-checks everything.
  const loyaltyOn = Boolean(config && config.loyalty && (config.loyalty.enabled || config.loyalty.offers));
  const [savedPhone, setSavedPhone] = useState(() => readSavedPhone());
  const [card, setCard] = useState(null);
  const [howOpen, setHowOpen] = useState(false);
  const [phoneInput, setPhoneInput] = useState("");
  const [useReward, setUseReward] = useState(false);
  const [typedOffer, setTypedOffer] = useState(null);
  const [optIn, setOptIn] = useState(false);
  useEffect(() => {
    if (!loyaltyOn || !savedPhone) return undefined;
    let live = true;
    api("/api/loyalty/card", { method: "POST", body: JSON.stringify({ phone: savedPhone }) })
      .then((reply) => live && setCard(reply.card))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [loyaltyOn, savedPhone]);
  const loyaltyPhone = loyaltyOn ? savedPhone || cleanMobile(phoneInput) : null;
  // Rewards and offers belong to a new order, never to items added to one.
  const discountLines = loyaltyOn && !joinTarget
    ? loyaltyCartLines({ card, useReward, offer: useReward ? null : typedOffer, subtotalCents: total })
    : [];
  const cartTotal = total + discountLines.reduce((sum, line) => sum + line.priceCents, 0);

  // The item most recently added from the menu, for its "+1" (n changes on every tap).
  const [lastAdd, setLastAdd] = useState({ id: null, n: 0 });
  const addOne = (itemId) => {
    setCart((current) => addToCart(current, itemId, [], 1));
    setLastAdd((cur) => ({ id: itemId, n: cur.n + 1 }));
  };
  const customisable = (item) => Boolean(item && item.groupIds && item.groupIds.length && itemGroups(item, groupsById).length);
  const openCustomise = (item, initial = null, editKey = null) => setCustomising({ item, initial, editKey });
  // From the customise sheet: a new line (merging with an identical one), or an edited line.
  const saveCustomised = ({ optionIds, qty, note }, button) => {
    const { item, editKey } = customising;
    const key = lineKey(item.id, optionIds);
    setCart((current) => (editKey ? replaceLine(current, editKey, item.id, optionIds, qty) : addToCart(current, item.id, optionIds, qty)));
    setItemNotes((current) => {
      const next = { ...current };
      if (editKey && editKey !== key) delete next[editKey];
      if (note) next[key] = note;
      else if (editKey) delete next[key];
      return next;
    });
    // A new line that merged into one already at the limit added nothing: no "+1", no throw.
    if (!editKey && canAdd(item, cart[key] ? cart[key].qty : 0)) {
      setLastAdd((cur) => ({ id: item.id, n: cur.n + 1 }));
      if (button) flyToCart(button);
    }
    setCustomising(null);
    if (editKey) setReopenCart(true);
  };
  const closeCustomise = () => {
    const wasEdit = customising && customising.editKey;
    setCustomising(null);
    if (wasEdit) setReopenCart(true);
  };
  // Tapping a cart line: the cart closes and the sheet opens on that line; saving brings the cart back.
  const editLine = (key) => {
    const line = lines.find((l) => l.key === key);
    if (!line) return;
    setSheetOpen(false);
    openCustomise(line.item, { optionIds: line.optionIds, qty: line.qty, note: itemNotes[key] || "" }, key);
  };
  useEffect(() => {
    if (!reopenCart) return;
    setReopenCart(false);
    if (lines.length) setSheetOpen(true);
  }, [reopenCart, lines.length]);
  const reduceMotion = useReducedMotionConfig();
  const tap = reduceMotion ? INSTANT : SNAPPY;
  const barIn = useEnter({ y: "110%" }, { y: 0 });

  // The cards are memoised, so a tap re-renders only the card that changed; they reach the page's
  // handlers through this one stable object.
  const handlers = useRef(null);
  handlers.current = {
    add: (itemId, button) => {
      const item = itemsById.get(itemId);
      if (customisable(item)) {
        openCustomise(item);
        return;
      }
      // The plain line's quantity before this tap decides; at the limit or sold out nothing happens.
      const current = cart[String(itemId)] ? cart[String(itemId)].qty : 0;
      addIfAllowed(item, current, () => addOne(itemId), () => flyToCart(button));
    },
    // The card's minus: one fewer of the plain line, or of the item's most recently added variation.
    minus: (itemId) => {
      const keys = Object.keys(cart).filter((key) => cart[key].itemId === itemId);
      const key = keys.includes(String(itemId)) ? String(itemId) : keys[keys.length - 1];
      if (key) setQty(key, cart[key].qty - 1);
    },
    broken: (src) => markImageBroken(src),
  };
  const actions = useMemo(
    () => ({
      add: (itemId, button) => handlers.current.add(itemId, button),
      minus: (itemId) => handlers.current.minus(itemId),
      broken: (src) => handlers.current.broken(src),
    }),
    []
  );

  // First paint of the menu: the first 8 cards on screen fade up in turn; cards further down fade up
  // once, the first time they scroll into view (one shared observer). Content is tappable throughout.
  // Never replayed: filtering or searching turns it off for good.
  const entry = useRef({ started: false, observer: null });
  useLayoutEffect(() => {
    if (!data || entry.current.started) return;
    entry.current.started = true;
    if (reduceMotion || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((item) => {
        if (!item.isIntersecting) return;
        item.target.classList.remove("entry-wait");
        item.target.classList.add("entry-in");
        observer.unobserve(item.target);
      });
    });
    entry.current.observer = observer;
    let shown = 0;
    document.querySelectorAll(".menu-sections .menu-item").forEach((card) => {
      const top = card.getBoundingClientRect().top;
      if (top >= window.innerHeight) {
        card.classList.add("entry-wait");
        observer.observe(card);
      } else if (shown < 8) {
        card.style.setProperty("--i", String(shown));
        card.classList.add("entry-in");
        shown += 1;
      }
    });
  }, [data, reduceMotion]);
  useEffect(() => {
    if (!filtering || !entry.current.observer) return;
    entry.current.observer.disconnect();
    entry.current.observer = null;
    document.querySelectorAll(".menu-item.entry-wait").forEach((card) => card.classList.remove("entry-wait"));
  }, [filtering]);
  useEffect(() => () => entry.current.observer && entry.current.observer.disconnect(), []);

  const setQty = (key, qty) => setCart((current) => setLineQty(current, key, qty));

  // Removing a line (swipe, or − at one) keeps it for 4 s so Undo can put it back exactly:
  // same key, quantity, options, note and place in the cart.
  const [removed, setRemoved] = useState(null);
  const removeLine = (line) => {
    const keys = Object.keys(cart);
    if (!cart[line.key]) return;
    setRemoved({ key: line.key, entry: cart[line.key], index: keys.indexOf(line.key), name: line.item.name, note: itemNotes[line.key] || "", at: Date.now() });
    setCart((current) => setLineQty(current, line.key, 0));
  };
  const undoRemove = () => {
    if (!removed) return;
    setCart((current) => {
      const entries = Object.entries(current).filter(([key]) => key !== removed.key);
      entries.splice(Math.min(removed.index, entries.length), 0, [removed.key, removed.entry]);
      return Object.fromEntries(entries);
    });
    if (removed.note) setItemNotes((current) => ({ ...current, [removed.key]: removed.note }));
    setRemoved(null);
  };
  // A line that left the cart (any − to zero, swipe, or Remove) takes its note with it, so re-adding the
  // item starts clean. Undo puts the note back from `removed`.
  useEffect(() => {
    setItemNotes((current) => {
      const stale = Object.keys(current).filter((key) => !cart[key]);
      if (!stale.length) return current;
      const next = { ...current };
      for (const key of stale) delete next[key];
      return next;
    });
  }, [cart]);
  useEffect(() => {
    if (!removed) return undefined;
    const timer = setTimeout(() => setRemoved(null), 4000);
    return () => clearTimeout(timer);
  }, [removed]);
  const undoToast = removed ? (
    <div className="undo-toast" role="status" key={removed.at}>
      <span>Removed {removed.name}</span>
      <button type="button" className="undo-btn" onClick={undoRemove}>
        Undo
      </button>
    </div>
  ) : null;

  // Scoped like the cart, so two tables sharing one browser never share a checkout key.
  const checkoutKey = checkoutStorageKey(cafeSlug(), activeTable);

  // The café's own config decides the rail: online only when this deployment reports a live gateway,
  // otherwise pay-at-counter. Never a hardcoded default — see src/lib/payments.js.
  const payOnline = gatewayEnabled(config);
  // The server reports when it cannot take an order (no tracking key configured). Only an explicit
  // `false` closes checkout, so a config from an older Worker without the field keeps ordering open.
  const orderingClosed = Boolean(config && config.ordering && config.ordering.available === false);
  // Whether this café checks the guest is here for this kind of order (see src/lib/guestLocation.js).
  const checkLocation = locationCheckApplies(config, payOnline);
  // A location refusal may be fixed by turning location on or stepping inside, so ask afresh next time.
  const LOCATION_CODES = ["location_outside", "location_required", "location_invalid"];

  const buildCheckoutPayload = () => ({
    ...(activeTable ? { tableId: Number(activeTable) } : {}),
    note,
    paymentMethod: checkoutPaymentMethod(config),
    // A line carries `note` only when the guest wrote one, and `optionIds` only when it has options, so
    // a cart of plain items sends exactly the body it always did (and an older pending checkout matches).
    items: lines
      .map((line) => {
        const itemNote = String(itemNotes[line.key] || "").trim();
        return {
          itemId: line.item.id,
          ...(line.optionIds.length ? { optionIds: [...line.optionIds].sort((a, b) => a - b) } : {}),
          qty: line.qty,
          ...(itemNote ? { note: itemNote } : {}),
        };
      })
      .sort((a, b) => a.itemId - b.itemId || lineKey(a.itemId, a.optionIds).localeCompare(lineKey(b.itemId, b.optionIds))),
    // Loyalty fields only when this café runs it and a number is known, so other checkouts are unchanged.
    ...(loyaltyPhone
      ? {
          loyaltyPhone,
          ...(useReward && card && card.canRedeem ? { loyaltyReward: true } : {}),
          ...(optIn && config.loyalty.offers ? { offersOptIn: true } : {}),
        }
      : {}),
    ...(loyaltyOn && typedOffer && !useReward ? { offerCode: typedOffer.code } : {}),
  });

  // A reload rebuilds the pending body from the stored note, so an untouched cart is the same checkout.
  useEffect(() => {
    const pending = readCheckout(checkoutKey);
    if (!pending) return;
    try {
      const parsed = JSON.parse(pending.body);
      if (typeof parsed.note === "string") setNote(parsed.note);
      if (Array.isArray(parsed.items)) {
        const restored = {};
        for (const line of parsed.items) {
          if (line && typeof line.note === "string" && line.note) restored[lineKey(line.itemId, line.optionIds)] = line.note;
        }
        setItemNotes(restored);
      }
    } catch {
      /* a corrupt entry is replaced only after a conclusive reply */
    }
  }, [checkoutKey]);

  // Items for the attached order: same lines, its own retry-safe key, and the order's tracking token.
  const addToOrder = async () => {
    const addKey = `${checkoutKey}:add:${joinTarget.orderId}`;
    setPlacing(true);
    try {
      const located = checkLocation ? await guestLocation(cafeSlug()) : {};
      const body = JSON.stringify({ items: buildCheckoutPayload().items, ...located });
      const attempt = openCheckout(addKey, body);
      const payload = await api(`/api/orders/${encodeURIComponent(joinTarget.orderId)}/items`, {
        method: "POST",
        headers: { "Idempotency-Key": attempt.key, "x-order-token": joinTarget.trackToken },
        body: attempt.body,
      });
      clearCheckout(addKey);
      localStorage.removeItem(cartKey);
      setCart({});
      setItemNotes({});
      setSheetOpen(false);
      navigate(orderLink(payload.order, joinTarget.trackToken, joinTarget.tableId));
    } catch (err) {
      if (err && (err.code === "idempotency_key_reused" || err.code === "order_closed")) clearCheckout(addKey);
      if (err && LOCATION_CODES.includes(err.code)) forgetGuestLocation(cafeSlug());
      if (err && err.code === "order_closed") {
        // Served, cancelled or yesterday's: the same cart goes in as a new order on the next tap.
        clearActiveOrder(cafeSlug(), joinTarget.orderId);
        setAdding(null);
        setComeback(null);
        setPlaceError(`Order ${joinLabel} is closed, so these items will go in as a new order. Tap the button again to send them.`);
      } else {
        setPlaceError(err.message);
        if (err && err.status === 409) setMenuAttempt((n) => n + 1);
      }
    } finally {
      setPlacing(false);
    }
  };

  const placeOrder = async () => {
    setPlaceError("");
    if (joinTarget) return addToOrder();
    if (!activeTable && !counterService) {
      setPlaceError("Pick your table first — the kitchen needs to know where to bring it.");
      return;
    }
    if (orderingClosed) {
      setPlaceError(ORDERING_CLOSED_MESSAGE);
      return;
    }
    setPlacing(true);

    const pending = readCheckout(checkoutKey);

    try {
      // Asked once per session; the reason is already on screen above the button.
      const located = checkLocation ? await guestLocation(cafeSlug()) : {};
      const body = JSON.stringify({ ...buildCheckoutPayload(), ...located });
      // The cart changed while a checkout was unresolved. Never re-POST the old body: if that request
      // never reached the server, the POST would place an order the guest no longer wants. Settle the
      // old key first, and trust only a terminal answer.
      if (checkoutAction(pending, body) === "verify") {
        const settled = await abandonPendingCheckout(checkoutKey, api);

        if (settled.state === "committed") {
          setResolvedOrder(
            settled.order ? { ...settled.order, trackToken: settled.trackToken || null } : null
          );
          return;
        }
        if (settled.state === "unverified") {
          setPlaceError("We couldn't verify your earlier checkout. Please start again, or ask our staff to look it up.");
          return;
        }
        if (settled.state !== "abandoned") {
          setPlaceError("We couldn't confirm your previous order yet. Please try again in a moment.");
          return;
        }
      }

      const attempt = openCheckout(checkoutKey, body);
      const payload = await api("/api/orders", {
        method: "POST",
        headers: { "Idempotency-Key": attempt.key },
        body: attempt.body,
      });

      clearCheckout(checkoutKey);
      writeActiveOrder(cafeSlug(), payload.order, payload.trackToken, activeTable);
      localStorage.removeItem(cartKey);
      setCart({});
      setNote("");
      setItemNotes({});
      // A number typed for stamps is remembered like the UPI one, so next time the card shows.
      if (!savedPhone && loyaltyPhone) {
        savePhone(loyaltyPhone);
        setSavedPhone(loyaltyPhone);
      }
      setUseReward(false);
      setTypedOffer(null);
      setOptIn(false);
      setSheetOpen(false);
      navigate(orderLink(payload.order, payload.trackToken, activeTable));
    } catch (err) {
      // A key the server has tied to another payload can never be ours again.
      if (err && (err.code === "idempotency_key_reused" || err.code === "checkout_abandoned")) {
        clearCheckout(checkoutKey);
      }
      if (err && LOCATION_CODES.includes(err.code)) forgetGuestLocation(cafeSlug());
      setPlaceError(err.message);
      // "Just sold out" (409): the menu on screen may be the embedded or saved copy, so refresh it and the
      // item shows as sold out next to the message.
      if (err && err.status === 409) setMenuAttempt((n) => n + 1);
    } finally {
      setPlacing(false);
    }
  };

  // The menu list, kept apart from the rest of the page: opening or closing the cart (or any other state
  // it doesn't read) must not re-render every section, which on a weak phone also re-measured each one.
  const menuSections = useMemo(
    () => (
      <div className="menu-sections">
        {(() => {
          // Layout and exit animations for the first 30 cards only; beyond that cards just switch.
          let index = 0;
          // The first 2 photos are fetched first, the first 4 straight away; the rest as they scroll near.
          let photos = 0;
          return visibleCategories.map((category) => (
            <m.section
              key={category.name}
              id={sectionId(category.name)}
              data-category={category.name}
              className="menu-section"
              layout={reduceMotion ? false : "position"}
              transition={tap}
            >
              <h2>{category.name}</h2>
              <ul className="menu-list">
                <AnimatePresence initial={false} mode="popLayout">
                  {category.items.map((item) => {
                    const live = index < 30;
                    index += 1;
                    const src = resolveMenuImage(item, category.name);
                    const priority = src && photos < 4 ? "high" : false;
                    if (src) photos += 1;
                    return (
                      <MenuItemCard
                        key={item.id}
                        item={item}
                        src={src}
                        priority={priority}
                        qty={qtyByItem.get(item.id) || 0}
                        customise={customisable(item)}
                        plusOne={lastAdd.id === item.id ? lastAdd.n : 0}
                        live={live}
                        reduce={Boolean(reduceMotion)}
                        actions={actions}
                      />
                    );
                  })}
                </AnimatePresence>
              </ul>
            </m.section>
          ));
        })()}
        <div ref={menuEnd} className="menu-end" aria-hidden="true" />
      </div>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleCategories, reduceMotion, brokenImages, groupsById, qtyByItem, lastAdd, actions]
  );

  // Everything that can stop the menu rendering is resolved into one failure with one retry. The café
  // itself comes first: until /api/config answers there is nothing to show a table picker for, and two
  // banners (tables + config) used to stack in the same card with two identical retries.
  const cafeFailed = Boolean(configError && !config);
  if (cafeFailed && isCafeNotFound(configError)) return <CafeNotFound />;
  const failure = cafeFailed
    ? {
        title: "We couldn't open this menu",
        message: configError.message,
        retry: () => {
          retryConfig();
          setTablesAttempt((n) => n + 1);
          setMenuAttempt((n) => n + 1);
        },
      }
    : error
      ? { title: "Hmm, that link didn't work", message: error, retry: () => setMenuAttempt((n) => n + 1) }
      : null;

  if (failure) {
    return (
      <main className="page-narrow">
        <div className="state-card">
          <span className="state-emoji" aria-hidden="true">
            🫥
          </span>
          <h1>{failure.title}</h1>
          <p className="muted">{failure.message}</p>
          <button type="button" className="btn primary" onClick={failure.retry}>
            Try again
          </button>
          <Link className="btn ghost" to={cafePath("")}>
            Back to the start
          </Link>
        </div>
      </main>
    );
  }

  // Until the café's settings arrive its name and service mode are unknown. Rendering anyway would show
  // the generic "Café" with a "Dine-in" badge, or ask a counter café's guest which table they are at,
  // and then flip. A neutral loading card is shown instead, as on the landing page.
  if (!config) {
    return (
      <main className="page-narrow">
        <div className="state-card" aria-busy="true">
          <span className="state-emoji" aria-hidden="true">
            ☕
          </span>
          <p className="muted">Loading…</p>
        </div>
      </main>
    );
  }

  if (!activeTable && !counterService) {
    return (
      <main className="page-narrow">
        <div className="state-card">
          <span className="state-emoji" aria-hidden="true">
            🪑
          </span>
          <h1>Which table are you at?</h1>
          <p className="muted">
            Scan the QR code on your table, or pick your table below to start an order.
          </p>
          {tables.length > 0 && (
            <div className="table-grid">
              {tables.map((table) => (
                <button key={table.id} type="button" className="table-chip" onClick={() => pickTable(table.id)}>
                  <span>{table.label}</span>
                  <small>{table.seats} seats</small>
                </button>
              ))}
            </div>
          )}
          {tables.length === 0 && !tablesError && <p className="muted small">Loading tables…</p>}
          {tablesError && <RetryNotice message={tablesError} onRetry={() => setTablesAttempt((n) => n + 1)} />}
        </div>
      </main>
    );
  }

  return (
    <main className={`menu-page${showComeback ? " has-order-bar" : ""}`}>
      <header className="menu-head">
        <span className="brand-mark small brand-initial" aria-hidden="true">
          {(cafe || "").trim().charAt(0).toUpperCase() || "☕"}
        </span>
        <div className="menu-head-text">
          <p className="eyebrow">{cafe}</p>
          <h1>Menu</h1>
        </div>
        <div className="table-badge">
          <span>{counterService ? "Pickup" : data && data.table ? data.table.label : `Table ${activeTable}`}</span>
          <small>{counterService ? "Counter service" : "Dine-in"}</small>
        </div>
      </header>

      {adding && (
        <div className="adding-banner" role="status">
          <span>
            Adding to <strong>Order {addingLabel}</strong>
          </span>
          <button type="button" className="link-btn" onClick={() => setAdding(null)}>
            Start a separate order
          </button>
        </div>
      )}

      {!data && !error && (
        <>
          <div className="category-nav-wrap">
            <div className="category-nav category-nav-skeleton" aria-hidden="true">
              {[0, 1, 2, 3].map((key) => (
                <span key={key} className="skeleton skeleton-pill" />
              ))}
            </div>
          </div>
          <SkeletonMenu />
        </>
      )}

      {data && menuEmpty && (
        <div className="state-card" role="status">
          <span className="state-emoji" aria-hidden="true">
            📋
          </span>
          <h2>Menu not available yet</h2>
          <p className="muted">
            {cafe} hasn&apos;t put its menu online yet. Please order with our staff for now — thank you for your
            patience.
          </p>
        </div>
      )}

      {data && !menuEmpty && (
        <>
          <StampCard card={card} onOpen={() => setHowOpen(true)} />
          {loyaltyOn && savedPhone && (
            <UsualCard
              phone={savedPhone}
              itemsById={itemsById}
              groupsById={groupsById}
              onAdd={(item, optionIds, button) => {
                const key = lineKey(item.id, optionIds);
                addIfAllowed(
                  item,
                  cart[key] ? cart[key].qty : 0,
                  () => {
                    setCart((current) => addToCart(current, item.id, optionIds, 1));
                    setLastAdd((cur) => ({ id: item.id, n: cur.n + 1 }));
                  },
                  () => button && flyToCart(button)
                );
              }}
              onCustomise={(item, optionIds) => openCustomise(item, { optionIds, qty: 1, note: "" })}
            />
          )}
          <HowItWorks
            open={howOpen}
            onClose={() => setHowOpen(false)}
            card={card}
            cafeName={cafe}
            offers={Boolean(config && config.loyalty && config.loyalty.offers)}
          />
          <div className="category-nav-wrap">
            <m.nav className="category-nav" aria-label="Menu categories" ref={categoryRail} layoutScroll>
              {visibleCategories.map((category) => {
                const current = activeCategory === category.name;
                return (
                  <button
                    key={category.name}
                    type="button"
                    className={current ? "active" : undefined}
                    aria-current={current ? "true" : undefined}
                    onClick={() => {
                      setActiveCategory(category.name);
                      spyPausedUntil.current = Date.now() + 900;
                      // The section's scroll-margin-top keeps its heading clear of the sticky rail.
                      document
                        .getElementById(sectionId(category.name))
                        ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
                    }}
                  >
                    {/* One dark pill, handed from chip to chip (layoutId), so it slides to the new one. */}
                    {current && <m.span layoutId="cat-pill" className="cat-pill" aria-hidden="true" transition={tap} />}
                    {category.name}
                  </button>
                );
              })}
            </m.nav>
            <span className="category-nav-fade" aria-hidden="true" />
          </div>

          {(showSearch || showVegFilter || showNonVegFilter) && (
            <div className="menu-tools">
              {showSearch && (
                <div className="menu-search">
                  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
                    <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
                    <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <input
                    type="search"
                    inputMode="search"
                    enterKeyHint="search"
                    autoComplete="off"
                    aria-label="Search the menu"
                    placeholder="Search the menu"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {query && (
                    <button type="button" className="menu-search-clear" aria-label="Clear search" onClick={() => setQuery("")}>
                      ×
                    </button>
                  )}
                </div>
              )}
              {showVegFilter && (
                <label className={`veg-toggle${vegOnly ? " on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={vegOnly}
                    onChange={(event) => {
                      setVegOnly(event.target.checked);
                      if (event.target.checked) setNonVegOnly(false);
                    }}
                  />
                  <span className="veg-switch" aria-hidden="true">
                    <span className="veg-knob" />
                  </span>
                  <DietMark diet="veg" />
                  <span>Veg</span>
                </label>
              )}
              {showNonVegFilter && (
                <label className={`veg-toggle nonveg${nonVegOnly ? " on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={nonVegOnly}
                    onChange={(event) => {
                      setNonVegOnly(event.target.checked);
                      if (event.target.checked) setVegOnly(false);
                    }}
                  />
                  <span className="veg-switch" aria-hidden="true">
                    <span className="veg-knob" />
                  </span>
                  <DietMark diet="nonveg" />
                  <span>Non-veg</span>
                </label>
              )}
            </div>
          )}

          {/* Announced, so a screen-reader user hears how many dishes are left after typing. */}
          <p className="sr-only" role="status" aria-live="polite">
            {filtering ? `${visibleCount} ${visibleCount === 1 ? "item" : "items"} shown` : ""}
          </p>

          {visibleCategories.length === 0 && (
            <div className="state-card fade-in">
              <h2>Nothing matches</h2>
              <p className="muted">
                {activeQuery.trim() ? `No items match “${activeQuery.trim()}”.` : "No items on this menu match your filters."}
              </p>
              <button type="button" className="btn ghost" onClick={clearFilters}>
                Show the full menu
              </button>
            </div>
          )}

          {menuSections}
        </>
      )}

      {data && <PoweredBy />}

      {/* Springs up with the first item and slides away when the cart empties. The count and total
          roll to their new value; the live region announces the final value once. */}
      <AnimatePresence initial={false}>
        {(itemCount > 0 || showComeback) && (
          <m.div
            key="cart-bar"
            className="cart-bar-wrap"
            {...barIn}
            exit={reduceMotion ? undefined : { y: "110%" }}
            transition={reduceMotion ? INSTANT : SPRING}
          >
            {showComeback && <ComebackBar order={comeback.order} to={orderLink(comeback.order, comeback.entry.trackToken, comeback.entry.tableId)} slim={itemCount > 0} />}
            {itemCount > 0 && (
            <CoffeeCartBar count={itemCount} onClick={() => setSheetOpen(true)}>
              <span className="cart-count">
                <Roll value={itemCount} />
              </span>
              <span className="cart-label">{joinTarget ? `Add to Order ${joinLabel}` : `${itemCount === 1 ? "item" : "items"} in your order`}</span>
              <span className="cart-total">
                <Roll value={total} text={money(total)} />
              </span>
              <span className="cart-arrow" aria-hidden="true">
                →
              </span>
            </CoffeeCartBar>
            )}
          </m.div>
        )}
      </AnimatePresence>
      {!sheetOpen && undoToast && <div className="undo-float">{undoToast}</div>}
      <p className="sr-only" aria-live="polite">
        {itemCount > 0 ? `${itemCount} ${itemCount === 1 ? "item" : "items"} in your order, ${money(total)}` : ""}
      </p>

      {resolvedOrder && (
        <div className="state-card" role="status">
          <p>
            Your earlier order was already placed — <strong>#{resolvedOrder.id}</strong>
            {resolvedOrder.queueNo != null ? ` · pickup number ${resolvedOrder.queueNo}` : ""}.
          </p>
          <p className="muted small">Your new items are still in the cart below.</p>
          <button
            type="button"
            onClick={() =>
              navigate(orderLink(resolvedOrder, resolvedOrder.trackToken, activeTable))
            }
          >
            Open order #{resolvedOrder.id}
          </button>
        </div>
      )}

      {customising && (
        <Suspense fallback={null}>
          <CustomiseSheet
            key={`${customising.item.id}:${customising.editKey || "new"}`}
            item={customising.item}
            groups={itemGroups(customising.item, groupsById)}
            initial={customising.initial}
            editing={Boolean(customising.editKey)}
            onSave={saveCustomised}
            onClose={closeCustomise}
          />
        </Suspense>
      )}

      {sheetUsed.current && (
        <Suspense fallback={null}>
          <CartSheet
            open={sheetOpen}
            lines={lines}
            note={note}
            // Additions carry no order-wide note, so the box is hidden rather than silently dropped.
            onNote={joinTarget ? null : setNote}
            itemNotes={itemNotes}
            onItemNote={setItemNote}
            onQty={setQty}
            onEditLine={editLine}
            onRemove={removeLine}
            undo={sheetOpen ? undoToast : null}
            onClose={() => setSheetOpen(false)}
            onPlace={placeOrder}
            placeLabel={joinTarget ? `Add to Order ${joinLabel}` : ""}
            locationNote={checkLocation ? LOCATION_REASON : ""}
            total={cartTotal}
            discountLines={discountLines}
            loyaltySlot={
              loyaltyOn && !joinTarget ? (
                <CartLoyalty
                  config={config}
                  card={card}
                  savedPhone={savedPhone}
                  showPhoneField={!savedPhone && !payOnline}
                  phoneInput={phoneInput}
                  onPhoneInput={setPhoneInput}
                  useReward={useReward}
                  onUseReward={setUseReward}
                  typedOffer={typedOffer}
                  onTypedOffer={setTypedOffer}
                  optIn={optIn}
                  onOptIn={setOptIn}
                  cafeName={cafe}
                />
              ) : null
            }
            placing={placing}
            error={placeError}
            payOnline={payOnline}
            testMode={paymentTestMode(config)}
            orderingClosed={orderingClosed}
            orderingClosedMessage={ORDERING_CLOSED_MESSAGE}
            tableLabel={counterService ? "Pickup order" : data && data.table ? data.table.label : `Table ${activeTable}`}
          />
        </Suspense>
      )}
    </main>
  );
}

const CartSheet = lazy(() => import("../components/CartSheet.jsx"));
// Downloads the first time a guest taps + on an item with options.
const CustomiseSheet = lazy(() => import("../components/CustomiseSheet.jsx"));

const INSTANT = { duration: 0 };
const CARD_EXIT = { opacity: 0, scale: 0.96, transition: { duration: 0.16, ease: "easeOut" } };

// The "continue your order" bar: what the guest owes, or how the order is coming along.
function ComebackBar({ order, to, slim }) {
  const label = orderLabel(order);
  const due = order.dueCents > 0;
  const ready = order.status === "ready";
  const text = due ? `Order ${label} · ${money(order.dueCents)} unpaid` : ready ? `Order ${label} · Ready! Collect it` : `Order ${label} · Preparing…`;
  return (
    <Link className={`order-bar${slim ? " slim" : ""}`} to={to} aria-label={`${text}: open your order${due ? " to pay" : ""}`}>
      <span className={`order-bar-dot ${due ? "due" : ready ? "ready" : "cooking"}`} aria-hidden="true" />
      <span className="order-bar-text">{text}</span>
      <span className="order-bar-go" aria-hidden="true">
        {due ? "Pay now →" : "→"}
      </span>
    </Link>
  );
}

// One menu card. Memoised: adding an item re-renders only that card. With `live`, it fades out and
// collapses when a filter hides it, and the cards around it slide into place (Motion layout).
// The add button and the − n + stepper are one control that grows and shrinks (Motion layout).
const MenuItemCard = memo(function MenuItemCard({ item, src, priority, qty, customise, plusOne, live, reduce, actions }) {
  const ready = useMotionReady();
  const move = reduce ? INSTANT : SNAPPY;
  const animated = live && ready && !reduce;
  // A plain item's card count is its one line, so at the limit + is off. With options, + opens the
  // sheet for a new variation, which has its own limit there. Sold out is not full.
  const full = item.available && !customise && !canAdd(item, qty);
  return (
    <m.li
      className={`menu-item${item.available ? "" : " sold-out"}`}
      layout={animated ? "position" : false}
      initial={animated ? { opacity: 0, scale: 0.96 } : false}
      animate={{ opacity: 1, scale: 1 }}
      exit={animated ? CARD_EXIT : undefined}
      transition={move}
    >
      {src ? (
        <span className="menu-thumb">
          {/* A photograph is content, so it keeps real alt text; the placeholder is decoration. */}
          <img
            src={src}
            alt={item.name}
            width="72"
            height="72"
            loading={priority ? "eager" : "lazy"}
            // React 18 passes the lowercase attribute through as is.
            fetchpriority={priority === "high" ? "high" : undefined}
            decoding="async"
            onError={() => actions.broken(src)}
          />
        </span>
      ) : (
        <span className="menu-thumb menu-thumb-placeholder" aria-hidden="true">
          {placeholderInitial(item)}
        </span>
      )}
      <div className="menu-text">
        <div className="menu-title">
          <h3 className="menu-name">
            <DietMark diet={item.diet} />
            {item.name}
          </h3>
          {!item.available && <span className="pill sold">Sold out</span>}
        </div>
        {item.description && <p className="menu-desc">{item.description}</p>}
        <div className="menu-foot">
          <span className="menu-price">{money(item.priceCents)}</span>
          {item.available && (
            <m.div
              className={qty ? "qty-ctl open" : "qty-ctl"}
              layout={ready && !reduce}
              transition={move}
              style={{ borderRadius: 999 }}
            >
              {qty > 0 && (
                <>
                  <m.button
                    type="button"
                    className="qty-minus"
                    layout={ready && !reduce ? "position" : false}
                    transition={move}
                    onClick={() => actions.minus(item.id)}
                    aria-label={`Remove one ${item.name}`}
                  >
                    −
                  </m.button>
                  <m.span className="qty-val" layout={ready && !reduce ? "position" : false} transition={move}>
                    <Roll value={qty} />
                  </m.span>
                </>
              )}
              <m.button
                type="button"
                className="qty-add"
                layout={ready && !reduce ? "position" : false}
                transition={move}
                onClick={(event) => actions.add(item.id, event.currentTarget)}
                disabled={full}
                aria-disabled={full ? "true" : undefined}
                aria-label={
                  full
                    ? `Maximum of ${MAX_QTY} reached for ${item.name}`
                    : customise
                      ? `Choose options for ${item.name}`
                      : qty
                        ? `Add one ${item.name}`
                        : `Add ${item.name} to your order`
                }
                aria-haspopup={customise ? "dialog" : undefined}
              >
                +
              </m.button>
            </m.div>
          )}
          {full && <span className="qty-max">Max {MAX_QTY} per order</span>}
          {plusOne > 0 && <PlusOne key={plusOne} />}
        </div>
      </div>
    </m.li>
  );
});

// A small "+1" that floats up from an add button and fades. Decoration only: nothing until Motion has
// loaded, and hidden from screen readers (the quantity itself is announced).
function PlusOne() {
  const ready = useMotionReady();
  if (!ready) return null;
  return (
    <m.span
      className="plus-one"
      aria-hidden="true"
      initial={{ opacity: 1, y: 0 }}
      animate={{ opacity: 0, y: -26 }}
      transition={{ duration: 0.7, ease: "easeOut" }}
    >
      +1
    </m.span>
  );
}

const ORDERING_CLOSED_MESSAGE =
  "Ordering from your phone isn't available right now. Please order with our staff at the counter.";

function RetryNotice({ message, onRetry }) {
  return (
    <div className="alert" role="alert">
      <p>{message}</p>
      <button type="button" className="btn ghost small-btn" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

// Section ids are derived from the category name, so the rail and the sections can never disagree.
function sectionId(name) {
  return `cat-${slug(name)}`;
}

// Any shape ever saved (including the old { itemId: qty }) reads as cart lines; nothing here can throw.
function readCart(cartKey) {
  try {
    const raw = localStorage.getItem(cartKey);
    return migrateCart(raw ? JSON.parse(raw) : {});
  } catch {
    return {};
  }
}

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

// Six cards shaped like the real ones (photo, name, description, price, round add button), so the
// swap to the real menu moves nothing.
function SkeletonMenu() {
  return (
    <div className="menu-sections" aria-hidden="true">
      {[0, 1].map((section) => (
        <div key={section} className="menu-section">
          <div className="skeleton-line skel w-30" />
          <ul className="menu-list">
            {[0, 1, 2].map((row) => (
              <li key={row} className="menu-item">
                <span className="menu-thumb skel" />
                <div className="menu-text">
                  <div className="skeleton-line skel w-60" />
                  <div className="skeleton-line skel w-90" />
                  <div className="menu-foot">
                    <span className="skeleton-line skel skel-price" />
                    <span className="skel skel-btn" />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
