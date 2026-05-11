import React, { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { initializeApp } from "firebase/app";
import { collection, doc, getFirestore, onSnapshot, runTransaction, setDoc, updateDoc } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyA3BOitZX1NuU9IE-u4W92JSRa9JXyt5c8",
  authDomain: "smart-stall-pust.firebaseapp.com",
  projectId: "smart-stall-pust",
  storageBucket: "smart-stall-pust.firebasestorage.app",
  messagingSenderId: "783164424363",
  appId: "1:783164424363:web:63b606273cad3cea2f37ee",
  measurementId: "G-0PQQYQS82S",
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

const DEFAULT_BUSINESS_ID = "smart-stall-pust";

const DEFAULT_MENU = [
  { id: "salad-bowl", name: "Fresh Salad Bowl", price: 120, category: "Low Calorie", emoji: "🥗" },
  { id: "grilled-chicken", name: "Grilled Chicken Bowl", price: 180, category: "Protein", emoji: "🍗" },
  { id: "fruit-cup", name: "Seasonal Fruit Cup", price: 90, category: "Fresh", emoji: "🍎" },
  { id: "oats", name: "Oats & Chia Pudding", price: 110, category: "Breakfast", emoji: "🥣" },
  { id: "sandwich", name: "Healthy Sandwich", price: 130, category: "Snack", emoji: "🥪" },
  { id: "juice", name: "No Sugar Fresh Juice", price: 80, category: "Drink", emoji: "🥤" },
];

const DEFAULT_SETTINGS = {
  businessName: "Smart Stall at PUST",
  pointsNeededForFreeItem: 10,
  claimValidMinutes: 5,
  staffPin: "2468",
  adminPin: "6385",
};

const initialData = {
  orders: [],
  customers: {},
  redemptions: [],
  pendingClaims: [],
  menu: DEFAULT_MENU,
  settings: DEFAULT_SETTINGS,
};

function slugify(value) {
  const clean = String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return clean || DEFAULT_BUSINESS_ID;
}

function getBusinessIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return slugify(params.get("business") || DEFAULT_BUSINESS_ID);
}

function businessPath(businessId, collectionName) {
  return collection(db, "businesses", businessId, collectionName);
}

function businessDocPath(businessId, collectionName, docId) {
  return doc(db, "businesses", businessId, collectionName, docId);
}

function businessSettingsDoc(businessId) {
  return doc(db, "businesses", businessId, "config", "settings");
}

function secureRandomCode(prefix = "HFS") {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]);
  return `${prefix}-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

function onlyDigits(value, maxLength = 6) {
  return String(value || "")
    .split("")
    .filter((char) => char >= "0" && char <= "9")
    .join("")
    .slice(0, maxLength);
}

function generateNumericCode(length = 6) {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  const max = 10 ** length;
  return String(bytes[0] % max).padStart(length, "0");
}

function normalizePhone(phone) {
  return String(phone || "")
    .split("")
    .filter((char) => (char >= "0" && char <= "9") || char === "+")
    .join("");
}

function formatMoney(amount) {
  return `৳${amount || 0}`;
}

function formatTimeLeft(expiresAt) {
  const ms = Math.max(0, Number(expiresAt || 0) - Date.now());
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function claimQrValue(code) {
  return `HFS_CLAIM:${code}`;
}

function extractClaimCode(rawValue) {
  const text = String(rawValue || "").trim();
  const payload = text.startsWith("HFS_CLAIM:") ? text.slice("HFS_CLAIM:".length) : text;
  return onlyDigits(payload, 6);
}

function isSellOrder(order) {
  return ["paid", "delivered"].includes(order.status);
}

function getSellDate(order) {
  return order.paidAt || order.deliveredAt || order.createdAt;
}

function getOrderItemCount(order) {
  return order.pointsEarned || (order.items || []).reduce((sum, item) => sum + (item.qty || 0), 0);
}

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function startOfCurrentWeek() {
  const date = new Date();
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

function startOfCurrentMonth() {
  const date = new Date();
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date;
}

function getStatsForRange(orders, startDate, endDate = new Date()) {
  const sellOrders = orders.filter((order) => {
    if (!isSellOrder(order)) return false;
    const sellDate = new Date(getSellDate(order));
    return sellDate >= startDate && sellDate <= endDate;
  });

  return {
    orderCount: sellOrders.length,
    itemCount: sellOrders.reduce((sum, order) => sum + getOrderItemCount(order), 0),
    revenue: sellOrders.reduce((sum, order) => sum + (order.total || 0), 0),
  };
}

function getAllTimeStats(orders) {
  const sellOrders = orders.filter(isSellOrder);
  return {
    orderCount: sellOrders.length,
    itemCount: sellOrders.reduce((sum, order) => sum + getOrderItemCount(order), 0),
    revenue: sellOrders.reduce((sum, order) => sum + (order.total || 0), 0),
  };
}

function getTopSellingItems(orders) {
  const itemMap = {};

  orders.filter(isSellOrder).forEach((order) => {
    (order.items || []).forEach((item) => {
      if (!itemMap[item.id]) {
        itemMap[item.id] = { name: item.name, qty: 0, revenue: 0 };
      }
      itemMap[item.id].qty += item.qty || 0;
      itemMap[item.id].revenue += (item.price || 0) * (item.qty || 0);
    });
  });

  return Object.values(itemMap).sort((a, b) => b.qty - a.qty);
}

function getFreeClaimStatsForRange(redemptions, startDate, endDate = new Date()) {
  const items = redemptions.filter((item) => {
    const claimDate = new Date(item.createdAt);
    return item.status === "redeemed" && claimDate >= startDate && claimDate <= endDate;
  });

  return {
    claimCount: items.length,
    pointsUsed: items.reduce((sum, item) => sum + (item.pointsUsed || 0), 0),
  };
}

function getAllTimeFreeClaimStats(redemptions) {
  const items = redemptions.filter((item) => item.status === "redeemed");
  return {
    claimCount: items.length,
    pointsUsed: items.reduce((sum, item) => sum + (item.pointsUsed || 0), 0),
  };
}

function sortNewestFirst(items) {
  return [...items].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

function getCustomer(data, phone) {
  const cleanPhone = normalizePhone(phone);
  const defaults = {
    phone: cleanPhone,
    points: 0,
    totalPaidOrders: 0,
    totalPaidItems: 0,
    totalFreeItems: 0,
    pin: "",
    loyaltyCode: secureRandomCode("LOYAL"),
  };

  return {
    ...defaults,
    ...(data.customers[cleanPhone] || {}),
    phone: cleanPhone,
  };
}

function statusBadge(status) {
  const map = {
    pending_payment: "bg-amber-100 text-amber-800 border-amber-200",
    paid: "bg-emerald-100 text-emerald-800 border-emerald-200",
    delivered: "bg-blue-100 text-blue-800 border-blue-200",
    cancelled: "bg-rose-100 text-rose-800 border-rose-200",
    redeemed: "bg-purple-100 text-purple-800 border-purple-200",
    pending: "bg-amber-100 text-amber-800 border-amber-200",
    expired: "bg-slate-100 text-slate-600 border-slate-200",
    failed: "bg-rose-100 text-rose-800 border-rose-200",
  };
  return map[status] || "bg-slate-100 text-slate-800 border-slate-200";
}

function Button({ children, onClick, disabled, variant = "primary", type = "button" }) {
  const variants = {
    primary: "bg-slate-950 text-white hover:bg-slate-800",
    secondary: "bg-white text-slate-950 border border-slate-200 hover:bg-slate-50",
    success: "bg-emerald-600 text-white hover:bg-emerald-700",
    danger: "bg-rose-600 text-white hover:bg-rose-700",
  };

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-2xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]}`}
    >
      {children}
    </button>
  );
}

function Card({ children, className = "" }) {
  return <div className={`rounded-3xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>{children}</div>;
}

function Field({ label, value, onChange, placeholder, type = "text" }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-2xl border border-slate-200 px-4 py-3 outline-none focus:border-slate-950"
      />
    </label>
  );
}

function ActionMessage({ children, tone = "emerald" }) {
  const toneClass =
    tone === "rose"
      ? "border-rose-200 bg-rose-50 text-rose-800"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : "border-emerald-200 bg-emerald-50 text-emerald-800";

  if (!children) return null;

  return (
    <div className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${toneClass}`}>
      {children}
    </div>
  );
}

function AccessLock({ title, description, value, onChange, onUnlock, message, buttonLabel = "Unlock" }) {
  return (
    <div className="mx-auto max-w-md py-10">
      <Card>
        <h2 className="text-xl font-bold">{title}</h2>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
        <div className="mt-5 space-y-4">
          <Field
            label="Access PIN"
            value={value}
            onChange={(nextValue) => onChange(onlyDigits(nextValue, 4))}
            placeholder="4 digit PIN"
            type="password"
          />
          <div className="space-y-3">
            <Button disabled={onlyDigits(value, 4).length !== 4} onClick={onUnlock}>{buttonLabel}</Button>
            <ActionMessage tone={message?.includes("Wrong") || message?.includes("ভুল") ? "rose" : "emerald"}>{message}</ActionMessage>
          </div>
        </div>
      </Card>
    </div>
  );
}

function ClaimQr({ code }) {
  return (
    <div className="mx-auto w-fit rounded-3xl border-4 border-slate-950 bg-white p-3">
      <QRCodeSVG value={claimQrValue(code)} size={176} level="M" includeMargin={false} />
    </div>
  );
}

function App() {
  const [businessId, setBusinessId] = useState(getBusinessIdFromUrl);
  const [businessInput, setBusinessInput] = useState(getBusinessIdFromUrl());
  const [data, setData] = useState(initialData);
  const [tab, setTab] = useState("customer");
  const [phone, setPhone] = useState("");
  const [cart, setCart] = useState({});
  const [message, setMessage] = useState("");
  const [orderMessage, setOrderMessage] = useState("");
  const [actionMessages, setActionMessages] = useState({});
  const [searchPhone, setSearchPhone] = useState("");
  const [customerPin, setCustomerPin] = useState("");
  const [customerRedeemPin, setCustomerRedeemPin] = useState("");
  const [latestClaimCode, setLatestClaimCode] = useState("");
  const [staffClaimCode, setStaffClaimCode] = useState("");
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerError, setScannerError] = useState("");
  const [loading, setLoading] = useState(true);
  const [staffPinInput, setStaffPinInput] = useState("");
  const [adminPinInput, setAdminPinInput] = useState("");
  const [staffUnlocked, setStaffUnlocked] = useState(() => sessionStorage.getItem(`smart_stall_staff_unlocked_${getBusinessIdFromUrl()}`) === "yes");
  const [adminUnlocked, setAdminUnlocked] = useState(() => sessionStorage.getItem(`smart_stall_admin_unlocked_${getBusinessIdFromUrl()}`) === "yes");
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    setData(initialData);
    setLoading(true);
    setStaffUnlocked(sessionStorage.getItem(`smart_stall_staff_unlocked_${businessId}`) === "yes");
    setAdminUnlocked(sessionStorage.getItem(`smart_stall_admin_unlocked_${businessId}`) === "yes");

    setDoc(businessSettingsDoc(businessId), DEFAULT_SETTINGS, { merge: true }).catch(() => {});
    DEFAULT_MENU.forEach((item) => {
      setDoc(businessDocPath(businessId, "menu", item.id), item, { merge: true }).catch(() => {});
    });

    const unsubSettings = onSnapshot(
      businessSettingsDoc(businessId),
      (snapshot) => {
        setData((current) => ({ ...current, settings: { ...DEFAULT_SETTINGS, ...(snapshot.data() || {}) } }));
      },
      () => setMessage("Business settings load করা যায়নি। Firestore rules/check করুন।")
    );

    const unsubMenu = onSnapshot(
      businessPath(businessId, "menu"),
      (snapshot) => {
        const menu = snapshot.docs
          .map((item) => ({ id: item.id, ...item.data() }))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        setData((current) => ({ ...current, menu: menu.length ? menu : DEFAULT_MENU }));
      },
      () => setMessage("Menu load করা যায়নি। Firestore rules/check করুন।")
    );

    const unsubOrders = onSnapshot(
      businessPath(businessId, "orders"),
      (snapshot) => {
        const orders = sortNewestFirst(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        setData((current) => ({ ...current, orders }));
        setLoading(false);
      },
      () => setMessage("Orders load করা যায়নি। Firestore rules/check করুন।")
    );

    const unsubCustomers = onSnapshot(
      businessPath(businessId, "customers"),
      (snapshot) => {
        const customers = {};
        snapshot.docs.forEach((item) => {
          customers[item.id] = { phone: item.id, ...item.data() };
        });
        setData((current) => ({ ...current, customers }));
      },
      () => setMessage("Customers load করা যায়নি। Firestore rules/check করুন।")
    );

    const unsubClaims = onSnapshot(
      businessPath(businessId, "pendingClaims"),
      (snapshot) => {
        const pendingClaims = sortNewestFirst(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        setData((current) => ({ ...current, pendingClaims }));
      },
      () => setMessage("Claim codes load করা যায়নি। Firestore rules/check করুন।")
    );

    const unsubRedemptions = onSnapshot(
      businessPath(businessId, "redemptions"),
      (snapshot) => {
        const redemptions = sortNewestFirst(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        setData((current) => ({ ...current, redemptions }));
      },
      () => setMessage("Redemptions load করা যায়নি। Firestore rules/check করুন।")
    );

    return () => {
      unsubSettings();
      unsubMenu();
      unsubOrders();
      unsubCustomers();
      unsubClaims();
      unsubRedemptions();
      stopStaffScanner();
    };
  }, [businessId]);

  function setActionMessage(key, text) {
    setActionMessages((current) => ({ ...current, [key]: text }));
  }

  function unlockStaff() {
    if (onlyDigits(staffPinInput, 4) === onlyDigits(data.settings.staffPin, 4)) {
      setStaffUnlocked(true);
      sessionStorage.setItem(`smart_stall_staff_unlocked_${businessId}`, "yes");
      setStaffPinInput("");
      setActionMessage("staffLock", "Staff access unlocked.");
      return;
    }

    setActionMessage("staffLock", "Wrong staff PIN.");
  }

  function unlockAdmin() {
    if (onlyDigits(adminPinInput, 4) === onlyDigits(data.settings.adminPin, 4)) {
      setAdminUnlocked(true);
      sessionStorage.setItem(`smart_stall_admin_unlocked_${businessId}`, "yes");
      setAdminPinInput("");
      setActionMessage("adminLock", "Admin stats unlocked.");
      return;
    }

    setActionMessage("adminLock", "Wrong admin PIN.");
  }

  function lockProtectedTabs() {
    setStaffUnlocked(false);
    setAdminUnlocked(false);
    sessionStorage.removeItem(`smart_stall_staff_unlocked_${businessId}`);
    sessionStorage.removeItem(`smart_stall_admin_unlocked_${businessId}`);
    setActionMessage("staffLock", "");
    setActionMessage("adminLock", "");
    setTab("customer");
  }

  const menu = data.menu || DEFAULT_MENU;
  const pointsNeededForFreeItem = Number(data.settings.pointsNeededForFreeItem || DEFAULT_SETTINGS.pointsNeededForFreeItem);
  const claimValidMinutes = Number(data.settings.claimValidMinutes || DEFAULT_SETTINGS.claimValidMinutes);
  const businessName = data.settings.businessName || DEFAULT_SETTINGS.businessName;
  const customerLink = `${window.location.origin}${window.location.pathname}?business=${businessId}`;

  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .map(([id, qty]) => ({ ...menu.find((item) => item.id === id), qty }))
      .filter((item) => item.id && item.qty > 0);
  }, [cart, menu]);

  const cartTotal = cartItems.reduce((sum, item) => sum + item.price * item.qty, 0);
  const cleanPhone = normalizePhone(phone);
  const activeCustomer = cleanPhone ? getCustomer(data, cleanPhone) : null;
  const activePendingClaim = latestClaimCode
    ? (data.pendingClaims || []).find((claim) => claim.code === latestClaimCode && claim.status === "pending")
    : null;

  function addToCart(id) {
    setCart((current) => ({ ...current, [id]: (current[id] || 0) + 1 }));
  }

  function removeFromCart(id) {
    setCart((current) => ({ ...current, [id]: Math.max((current[id] || 0) - 1, 0) }));
  }

  async function placeOrder(event) {
    event.preventDefault();
    setMessage("");
    setOrderMessage("");

    if (!cleanPhone || cleanPhone.length < 8) {
      setOrderMessage("সঠিক মোবাইল নম্বর দিন।");
      return;
    }

    if (!cartItems.length) {
      setOrderMessage("কমপক্ষে একটি খাবার সিলেক্ট করুন।");
      return;
    }

    const customer = getCustomer(data, cleanPhone);
    const cleanPin = onlyDigits(customerPin, 4);

    if (!customer.pin && cleanPin.length !== 4) {
      setOrderMessage("নতুন customer-এর জন্য ৪ digit PIN সেট করুন। এই PIN দিয়ে পরে free item claim হবে।");
      return;
    }

    if (!customer.pin) {
      customer.pin = cleanPin;
    }

    const pointsEarned = cartItems.reduce((sum, item) => sum + item.qty, 0);
    const couponCodes = Array.from({ length: pointsEarned }, () => secureRandomCode("HFS"));
    const orderId = secureRandomCode("ORD");

    const order = {
      id: orderId,
      couponCode: couponCodes[0],
      couponCodes,
      pointsEarned,
      phone: cleanPhone,
      items: cartItems.map(({ id, name, price, qty }) => ({ id, name, price, qty })),
      total: cartTotal,
      status: "pending_payment",
      paymentReference: "",
      createdAt: new Date().toISOString(),
      paidAt: null,
      deliveredAt: null,
      pointAdded: false,
    };

    try {
      await setDoc(businessDocPath(businessId, "customers", cleanPhone), customer, { merge: true });
      await setDoc(businessDocPath(businessId, "orders", orderId), order);
      setCart({});
      setCustomerPin("");
      setOrderMessage(`অর্ডার তৈরি হয়েছে। অর্ডার আইডি: ${order.id}. Payment confirm হলে ${pointsEarned} point যোগ হবে।`);
    } catch {
      setOrderMessage("Order save করা যায়নি। Internet/Firestore rules check করুন।");
    }
  }

  async function confirmPayment(orderId) {
    try {
      const result = await runTransaction(db, async (transaction) => {
        const orderRef = businessDocPath(businessId, "orders", orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) return { ok: false, message: "Order পাওয়া যায়নি।" };

        const order = { id: orderSnap.id, ...orderSnap.data() };
        if (order.status !== "pending_payment") return { ok: false, message: "এই order আগে থেকেই confirmed বা processed।" };

        const customerRef = businessDocPath(businessId, "customers", order.phone);
        const customerSnap = await transaction.get(customerRef);
        const customerData = customerSnap.exists() ? customerSnap.data() : {};
        const customer = getCustomer({ customers: { [order.phone]: customerData } }, order.phone);
        const pointsEarned = getOrderItemCount(order);

        const nextCustomer = {
          ...customer,
          points: (customer.points || 0) + pointsEarned,
          totalPaidOrders: (customer.totalPaidOrders || 0) + 1,
          totalPaidItems: (customer.totalPaidItems || 0) + pointsEarned,
        };

        transaction.set(customerRef, nextCustomer, { merge: true });
        transaction.update(orderRef, {
          status: "paid",
          paidAt: new Date().toISOString(),
          paymentReference: secureRandomCode("PAY"),
          pointAdded: true,
        });

        return { ok: true, message: `${pointsEarned} point যোগ হয়েছে।` };
      });

      setActionMessage(`confirm-${orderId}`, result.message);
    } catch {
      setActionMessage(`confirm-${orderId}`, "Payment confirm করা যায়নি। Internet/Firestore rules check করুন।");
    }
  }

  async function markDelivered(orderId) {
    try {
      await updateDoc(businessDocPath(businessId, "orders", orderId), {
        status: "delivered",
        deliveredAt: new Date().toISOString(),
      });
      setActionMessage(`deliver-${orderId}`, "Order delivered mark হয়েছে।");
    } catch {
      setActionMessage(`deliver-${orderId}`, "Delivered mark করা যায়নি।");
    }
  }

  async function generateCustomerClaimCode(phoneNumber, pinInput) {
    const clean = normalizePhone(phoneNumber);
    if (!clean) return;

    const customer = getCustomer(data, clean);
    if (customer.points < pointsNeededForFreeItem) {
      setActionMessage("claim", `এই কাস্টমারের এখনও ${pointsNeededForFreeItem} পয়েন্ট হয়নি।`);
      return;
    }

    if (!customer.pin) {
      setActionMessage("claim", "এই customer-এর PIN সেট করা নেই। নতুন order করার সময় PIN সেট করতে হবে।");
      return;
    }

    if (onlyDigits(pinInput, 4) !== customer.pin) {
      setActionMessage("claim", "PIN ভুল। কোনো point কাটা হয়নি।");
      return;
    }

    const existingClaims = data.pendingClaims || [];
    let code = generateNumericCode(6);
    let attempts = 0;
    while (existingClaims.some((claim) => claim.code === code && claim.status === "pending" && Date.now() < claim.expiresAt) && attempts < 20) {
      code = generateNumericCode(6);
      attempts += 1;
    }

    const claim = {
      id: code,
      code,
      phone: clean,
      pointsToUse: pointsNeededForFreeItem,
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + claimValidMinutes * 60 * 1000,
    };

    try {
      await setDoc(businessDocPath(businessId, "pendingClaims", code), claim);
      setCustomerRedeemPin("");
      setLatestClaimCode(code);
      setActionMessage("claim", "Claim code তৈরি হয়েছে। Staff এই screen থেকে code scan/verify করবে। Point এখনো কাটেনি।");
    } catch {
      setActionMessage("claim", "Claim code তৈরি করা যায়নি। Internet/Firestore rules check করুন।");
    }
  }

  function stopStaffScanner() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScannerActive(false);
  }

  async function startStaffScanner() {
    setScannerError("");

    if (!("BarcodeDetector" in window)) {
      setScannerError("এই browser camera QR scan support করছে না। Manual ৬ digit code input ব্যবহার করুন।");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerError("Camera permission পাওয়া যাচ্ছে না। Manual ৬ digit code input ব্যবহার করুন।");
      return;
    }

    try {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScannerActive(true);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const scanLoop = async () => {
        if (!streamRef.current || !videoRef.current) return;

        try {
          const barcodes = await detector.detect(videoRef.current);
          if (barcodes.length > 0) {
            const code = extractClaimCode(barcodes[0].rawValue);
            if (code) {
              setStaffClaimCode(code);
              stopStaffScanner();
              verifyClaimCode(code);
              return;
            }
          }
        } catch {
          // Keep scanning. Manual input remains available.
        }

        requestAnimationFrame(scanLoop);
      };

      requestAnimationFrame(scanLoop);
      setActionMessage("scanner", "Scanner চালু হয়েছে। Customer phone-এর claim QR camera-তে ধরুন।");
    } catch {
      stopStaffScanner();
      setScannerError("Camera চালু করা যায়নি। Permission allow করুন অথবা manual code input ব্যবহার করুন।");
    }
  }

  async function verifyClaimCode(claimCode) {
    const code = onlyDigits(extractClaimCode(claimCode) || claimCode, 6);
    if (code.length !== 6) {
      setActionMessage("verify", "৬ digit claim code দিন বা scan করুন।");
      return;
    }

    try {
      const result = await runTransaction(db, async (transaction) => {
        const claimRef = businessDocPath(businessId, "pendingClaims", code);
        const claimSnap = await transaction.get(claimRef);
        if (!claimSnap.exists()) {
          return { ok: false, message: "Invalid বা already used claim code। কোনো point কাটা হয়নি।" };
        }

        const claim = { id: claimSnap.id, ...claimSnap.data() };
        if (claim.status !== "pending") {
          return { ok: false, message: "Invalid বা already used claim code। কোনো point কাটা হয়নি।" };
        }

        if (Date.now() > claim.expiresAt) {
          transaction.update(claimRef, { status: "expired" });
          return { ok: false, message: "Claim code expire হয়েছে। কোনো point কাটা হয়নি। Customer নতুন code generate করবে।" };
        }

        const customerRef = businessDocPath(businessId, "customers", claim.phone);
        const customerSnap = await transaction.get(customerRef);
        const customerData = customerSnap.exists() ? customerSnap.data() : {};
        const customer = getCustomer({ customers: { [claim.phone]: customerData } }, claim.phone);

        if ((customer.points || 0) < claim.pointsToUse) {
          transaction.update(claimRef, { status: "failed", failedReason: "not_enough_points" });
          return { ok: false, message: "এই customer-এর point কম। কোনো point কাটা হয়নি।" };
        }

        const redemptionId = secureRandomCode("FREE");
        const redemption = {
          id: redemptionId,
          phone: claim.phone,
          itemName: "Free Food Item",
          pointsUsed: claim.pointsToUse,
          status: "redeemed",
          createdAt: new Date().toISOString(),
          claimCode: code,
          claimId: claim.id,
        };

        const nextCustomer = {
          ...customer,
          points: (customer.points || 0) - claim.pointsToUse,
          totalFreeItems: (customer.totalFreeItems || 0) + 1,
        };

        transaction.set(customerRef, nextCustomer, { merge: true });
        transaction.update(claimRef, {
          status: "redeemed",
          redeemedAt: new Date().toISOString(),
          redemptionId,
        });
        transaction.set(businessDocPath(businessId, "redemptions", redemptionId), redemption);

        return { ok: true, message: `Claim verified. Free item দেওয়া যাবে। Redemption ID: ${redemptionId}` };
      });

      setActionMessage("verify", result.message);
      if (result.ok) {
        setStaffClaimCode("");
        if (latestClaimCode === code) setLatestClaimCode("");
      }
    } catch {
      setActionMessage("verify", "Claim verify করা যায়নি। Internet/Firestore rules check করুন। কোনো point কাটা হয়নি।");
    }
  }

  function simulateScanLatestClaim() {
    if (!latestClaimCode) {
      setActionMessage("claim", "Customer screen-এ কোনো active claim code নেই।");
      return;
    }
    setTab("loyalty");
    setStaffClaimCode(latestClaimCode);
    setActionMessage("verify", "Customer screen থেকে code scan করা হয়েছে। Verify Code & Redeem চাপলে success হলে point কাটবে।");
  }

  function switchBusiness(event) {
    event.preventDefault();
    const nextBusinessId = slugify(businessInput);
    const nextUrl = `${window.location.pathname}?business=${nextBusinessId}`;
    window.history.pushState({}, "", nextUrl);
    setBusinessId(nextBusinessId);
    setBusinessInput(nextBusinessId);
    setCart({});
    setPhone("");
    setSearchPhone("");
    setLatestClaimCode("");
    setStaffClaimCode("");
    setActionMessages({});
    setTab("customer");
  }

  function clearScreen() {
    setCart({});
    setPhone("");
    setSearchPhone("");
    setCustomerPin("");
    setCustomerRedeemPin("");
    setLatestClaimCode("");
    setStaffClaimCode("");
    setStaffPinInput("");
    setAdminPinInput("");
    setOrderMessage("");
    setActionMessages({});
    stopStaffScanner();
    setScannerError("");
    setMessage("");
  }

  const pendingOrders = data.orders.filter((order) => order.status === "pending_payment");
  const paidOrders = data.orders.filter((order) => order.status === "paid");
  const completedOrders = data.orders.filter((order) => order.status === "delivered");
  const searchedPhoneClean = normalizePhone(searchPhone);
  const searchedCustomer = searchedPhoneClean ? getCustomer(data, searchedPhoneClean) : null;
  const searchedOrders = searchedPhoneClean ? data.orders.filter((order) => order.phone === searchedPhoneClean) : [];
  const todayStats = getStatsForRange(data.orders, startOfToday());
  const weeklyStats = getStatsForRange(data.orders, startOfCurrentWeek());
  const monthlyStats = getStatsForRange(data.orders, startOfCurrentMonth());
  const allTimeStats = getAllTimeStats(data.orders);
  const topSellingItems = getTopSellingItems(data.orders);
  const todayFreeClaimStats = getFreeClaimStatsForRange(data.redemptions, startOfToday());
  const weeklyFreeClaimStats = getFreeClaimStatsForRange(data.redemptions, startOfCurrentWeek());
  const monthlyFreeClaimStats = getFreeClaimStatsForRange(data.redemptions, startOfCurrentMonth());
  const allTimeFreeClaimStats = getAllTimeFreeClaimStats(data.redemptions);
  const activeClaims = (data.pendingClaims || []).filter((claim) => claim.status === "pending" && Date.now() < claim.expiresAt);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-emerald-700">{businessName}</p>
            <h1 className="text-2xl font-bold tracking-tight">QR Order & Loyalty System</h1>
            <p className="mt-1 text-xs text-slate-500">Business ID: {businessId}</p>
            {loading && <p className="text-sm text-slate-500">Firestore data loading...</p>}
          </div>

          <div className="flex flex-col gap-3 sm:items-end">
            <form onSubmit={switchBusiness} className="flex flex-wrap gap-2">
              <input
                value={businessInput}
                onChange={(event) => setBusinessInput(slugify(event.target.value))}
                placeholder="business-id"
                className="w-44 rounded-2xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-950"
              />
              <Button type="submit" variant="secondary">Switch Business</Button>
            </form>

            <div className="flex flex-wrap gap-2">
              <Button variant={tab === "customer" ? "primary" : "secondary"} onClick={() => setTab("customer")}>Customer</Button>
              <Button variant={tab === "staff" ? "primary" : "secondary"} onClick={() => setTab("staff")}>Staff</Button>
              <Button variant={tab === "loyalty" ? "primary" : "secondary"} onClick={() => setTab("loyalty")}>Loyalty</Button>
              <Button variant={tab === "stats" ? "primary" : "secondary"} onClick={() => setTab("stats")}>Stats</Button>
              {(staffUnlocked || adminUnlocked) && <Button variant="secondary" onClick={lockProtectedTabs}>Lock</Button>}
              <Button variant="danger" onClick={clearScreen}>Clear Screen</Button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {message && (
          <div className="mb-5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium shadow-sm">
            {message}
          </div>
        )}

        {tab === "customer" && (
          <div className="grid gap-5 lg:grid-cols-[1fr_390px]">
            <section>
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">Menu</h2>
                  <p className="text-sm text-slate-600">Customer QR scan করলে এই business page দেখবে।</p>
                  <p className="mt-1 break-all text-xs text-slate-500">Customer link: {customerLink}</p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {menu.map((item) => (
                  <Card key={item.id}>
                    <div className="mb-4 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-4xl">{item.emoji}</div>
                        <h3 className="mt-3 text-lg font-bold">{item.name}</h3>
                        <p className="text-sm text-slate-500">{item.category}</p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-bold">{formatMoney(item.price)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 rounded-2xl bg-slate-100 p-1">
                        <button type="button" className="h-8 w-8 rounded-xl bg-white font-bold" onClick={() => removeFromCart(item.id)}>-</button>
                        <span className="min-w-6 text-center text-sm font-bold">{cart[item.id] || 0}</span>
                        <button type="button" className="h-8 w-8 rounded-xl bg-white font-bold" onClick={() => addToCart(item.id)}>+</button>
                      </div>
                      <Button onClick={() => addToCart(item.id)}>Add</Button>
                    </div>
                  </Card>
                ))}
              </div>
            </section>

            <aside>
              <Card className="sticky top-28">
                <h2 className="text-xl font-bold">Order & Claim</h2>
                <p className="mt-1 text-sm text-slate-600">Payment confirm হলে point যোগ হবে। Free claim-এ point কাটবে শুধু staff verify success হলে।</p>

                <form onSubmit={placeOrder} className="mt-5 space-y-4">
                  <Field label="Customer Mobile" value={phone} onChange={setPhone} placeholder="01XXXXXXXXX" />

                  {activeCustomer && !activeCustomer.pin && (
                    <Field
                      label="Set 4 digit PIN"
                      value={customerPin}
                      onChange={(value) => setCustomerPin(onlyDigits(value, 4))}
                      placeholder="1234"
                    />
                  )}

                  {activeCustomer && (
                    <div className="rounded-2xl bg-emerald-50 p-4 text-sm">
                      <p className="font-bold text-emerald-800">Current loyalty points: {activeCustomer.points}</p>
                      <p className="mt-1 text-emerald-700">আর {Math.max(pointsNeededForFreeItem - activeCustomer.points, 0)} পয়েন্ট হলে free item।</p>

                      {activeCustomer.pin && activeCustomer.points >= pointsNeededForFreeItem && (
                        <div className="mt-4 space-y-3 rounded-2xl bg-white p-3">
                          <p className="font-bold text-slate-800">Free claim screen</p>
                          <p className="text-slate-600">Customer PIN দিলে screen-এ scan code আসবে। Point এখনই কাটবে না।</p>
                          <Field
                            label="Customer PIN"
                            value={customerRedeemPin}
                            onChange={(value) => setCustomerRedeemPin(onlyDigits(value, 4))}
                            placeholder="4 digit PIN"
                          />
                          <div className="space-y-3">
                            <Button
                              variant="success"
                              disabled={onlyDigits(customerRedeemPin, 4).length !== 4}
                              onClick={() => generateCustomerClaimCode(cleanPhone, customerRedeemPin)}
                            >
                              Claim Free Item
                            </Button>
                            <ActionMessage tone={actionMessages.claim?.includes("ভুল") || actionMessages.claim?.includes("যায়নি") || actionMessages.claim?.includes("হয়নি") ? "rose" : "emerald"}>
                              {actionMessages.claim}
                            </ActionMessage>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activePendingClaim && (
                    <div className="rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-4 text-center">
                      <p className="text-sm font-bold text-emerald-800">Show this screen to staff</p>
                      <div className="my-4">
                        <ClaimQr code={activePendingClaim.code} />
                      </div>
                      <p className="text-5xl font-black tracking-[0.25em] text-slate-950">{activePendingClaim.code}</p>
                      <p className="mt-2 text-sm text-slate-600">Valid for {formatTimeLeft(activePendingClaim.expiresAt)}</p>
                      <p className="mt-1 text-xs text-slate-500">Staff site থেকে এই QR scan করলে success হলে তবেই point কাটবে।</p>
                      <div className="mt-4 flex justify-center">
                        <div className="space-y-3">
                          <Button variant="secondary" onClick={simulateScanLatestClaim}>Simulate Staff Scan</Button>
                          <ActionMessage tone="amber">{actionMessages.verify}</ActionMessage>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    {cartItems.length === 0 && <p className="text-sm text-slate-500">কার্ট খালি।</p>}
                    {cartItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-2xl bg-slate-50 p-3 text-sm">
                        <div>
                          <p className="font-semibold">{item.name}</p>
                          <p className="text-slate-500">{item.qty} × {formatMoney(item.price)}</p>
                        </div>
                        <p className="font-bold">{formatMoney(item.qty * item.price)}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-200 pt-4">
                    <span className="font-bold">Total</span>
                    <span className="text-xl font-black">{formatMoney(cartTotal)}</span>
                  </div>

                  <div className="flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                    <span className="font-bold">Points after payment</span>
                    <span className="font-black">+{cartItems.reduce((sum, item) => sum + item.qty, 0)}</span>
                  </div>

                  <div className="space-y-3">
                    <Button type="submit" disabled={!cartItems.length}>Place Order</Button>
                    {orderMessage && (
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                        {orderMessage}
                      </div>
                    )}
                  </div>
                </form>
              </Card>
            </aside>
          </div>
        )}

        {tab === "staff" && !staffUnlocked && (
          <AccessLock
            title="Staff Access Locked"
            description="Payment confirm, delivery update, and order controls use করার জন্য staff PIN দিন।"
            value={staffPinInput}
            onChange={setStaffPinInput}
            onUnlock={unlockStaff}
            message={actionMessages.staffLock}
            buttonLabel="Unlock Staff"
          />
        )}

        {tab === "staff" && staffUnlocked && (
          <div className="space-y-5">
            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <p className="text-sm text-slate-500">Pending Payment</p>
                <p className="mt-2 text-3xl font-black">{pendingOrders.length}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Ready to Deliver</p>
                <p className="mt-2 text-3xl font-black">{paidOrders.length}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Delivered</p>
                <p className="mt-2 text-3xl font-black">{completedOrders.length}</p>
              </Card>
            </div>

            <Card>
              <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="text-xl font-bold">Orders</h2>
                  <p className="text-sm text-slate-600">ভিড়ের সময় staff শুধু payment confirm আর delivered mark করবে।</p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-3">Order</th>
                      <th className="py-3">Customer</th>
                      <th className="py-3">Items</th>
                      <th className="py-3">Total</th>
                      <th className="py-3">Status</th>
                      <th className="py-3">Points</th>
                      <th className="py-3">Coupons</th>
                      <th className="py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.length === 0 && (
                      <tr>
                        <td colSpan="8" className="py-8 text-center text-slate-500">No orders yet.</td>
                      </tr>
                    )}
                    {data.orders.map((order) => (
                      <tr key={order.id} className="border-b border-slate-100 align-top">
                        <td className="py-3 font-semibold">{order.id}</td>
                        <td className="py-3">{order.phone}</td>
                        <td className="py-3">
                          {(order.items || []).map((item) => (
                            <div key={`${order.id}-${item.id}`}>{item.name} × {item.qty}</div>
                          ))}
                        </td>
                        <td className="py-3 font-bold">{formatMoney(order.total)}</td>
                        <td className="py-3">
                          <span className={`rounded-full border px-3 py-1 text-xs font-bold ${statusBadge(order.status)}`}>{String(order.status || "").replace("_", " ")}</span>
                        </td>
                        <td className="py-3 font-bold">+{getOrderItemCount(order)}</td>
                        <td className="py-3 font-mono text-xs">
                          {(order.couponCodes || [order.couponCode]).map((code) => (
                            <div key={`${order.id}-${code}`}>{code}</div>
                          ))}
                        </td>
                        <td className="py-3 text-right">
                          <div className="flex flex-col items-end gap-2">
                            {order.status === "pending_payment" && <Button variant="success" onClick={() => confirmPayment(order.id)}>Confirm Pay</Button>}
                            {order.status === "paid" && <Button onClick={() => markDelivered(order.id)}>Delivered</Button>}
                            <ActionMessage tone={(actionMessages[`confirm-${order.id}`] || actionMessages[`deliver-${order.id}`])?.includes("যায়নি") ? "rose" : "emerald"}>
                              {actionMessages[`confirm-${order.id}`] || actionMessages[`deliver-${order.id}`]}
                            </ActionMessage>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}

        {tab === "loyalty" && !staffUnlocked && (
          <AccessLock
            title="Loyalty Access Locked"
            description="Free claim scan/verify করতে staff PIN দরকার।"
            value={staffPinInput}
            onChange={setStaffPinInput}
            onUnlock={unlockStaff}
            message={actionMessages.staffLock}
            buttonLabel="Unlock Staff"
          />
        )}

        {tab === "loyalty" && staffUnlocked && (
          <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
            <Card>
              <h2 className="text-xl font-bold">Staff Claim Scanner</h2>
              <p className="mt-1 text-sm text-slate-600">Customer phone screen থেকে QR scan করুন। Success হলেই point কাটবে। Fail হলে point safe থাকবে।</p>

              <div className="mt-5 space-y-4">
                <div className="space-y-3 rounded-2xl bg-slate-50 p-3">
                  <div className="flex flex-wrap gap-2">
                    <div className="space-y-2">
                      <Button variant="primary" onClick={startStaffScanner} disabled={scannerActive}>Start QR Scan</Button>
                      <ActionMessage tone="amber">{actionMessages.scanner}</ActionMessage>
                    </div>
                    <Button variant="secondary" onClick={stopStaffScanner} disabled={!scannerActive}>Stop Scan</Button>
                  </div>
                  {scannerError && <p className="text-sm font-medium text-rose-700">{scannerError}</p>}
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className={`w-full rounded-2xl border border-slate-200 bg-slate-950 ${scannerActive ? "block" : "hidden"}`}
                  />
                </div>
                <Field
                  label="Manual 6 Digit Claim Code"
                  value={staffClaimCode}
                  onChange={(value) => setStaffClaimCode(onlyDigits(value, 6))}
                  placeholder="123456"
                />
                <div className="space-y-3">
                  <Button
                    variant="success"
                    disabled={onlyDigits(staffClaimCode, 6).length !== 6}
                    onClick={() => verifyClaimCode(staffClaimCode)}
                  >
                    Verify Code & Redeem
                  </Button>
                  <ActionMessage tone={actionMessages.verify?.includes("verified") || actionMessages.verify?.includes("দেওয়া") ? "emerald" : "rose"}>
                    {actionMessages.verify}
                  </ActionMessage>
                </div>

                <div className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-bold">Safe rule</p>
                  <p>Invalid, expired, already used, অথবা scan fail হলে point কাটবে না। Point কাটবে শুধু verified success হলে।</p>
                </div>
              </div>
            </Card>

            <div className="space-y-5">
              <Card>
                <h2 className="text-xl font-bold">Customer Lookup</h2>
                <div className="mt-4 space-y-4">
                  <Field label="Customer Mobile" value={searchPhone} onChange={setSearchPhone} placeholder="01XXXXXXXXX" />

                  {searchedCustomer && searchedPhoneClean && (
                    <div className="rounded-3xl bg-slate-50 p-4">
                      <p className="text-sm text-slate-500">Phone</p>
                      <p className="font-bold">{searchedPhoneClean}</p>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-2xl bg-white p-3">
                          <p className="text-xs text-slate-500">Points</p>
                          <p className="text-2xl font-black">{searchedCustomer.points}</p>
                        </div>
                        <div className="rounded-2xl bg-white p-3">
                          <p className="text-xs text-slate-500">Paid Items</p>
                          <p className="text-2xl font-black">{searchedCustomer.totalPaidItems || 0}</p>
                        </div>
                        <div className="rounded-2xl bg-white p-3">
                          <p className="text-xs text-slate-500">Free Items</p>
                          <p className="text-2xl font-black">{searchedCustomer.totalFreeItems}</p>
                        </div>
                        <div className="rounded-2xl bg-white p-3">
                          <p className="text-xs text-slate-500">PIN</p>
                          <p className="text-2xl font-black">{searchedCustomer.pin ? "Set" : "No"}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              <Card>
                <h2 className="text-xl font-bold">Active Claim Codes</h2>
                <div className="mt-4 space-y-3">
                  {activeClaims.length === 0 && <p className="text-sm text-slate-500">No active claim code.</p>}
                  {activeClaims.map((claim) => (
                    <div key={claim.id} className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-mono text-lg font-black">{claim.code}</p>
                          <p className="text-slate-600">Phone: {claim.phone}</p>
                          <p className="text-slate-600">Time left: {formatTimeLeft(claim.expiresAt)}</p>
                        </div>
                        <div className="space-y-2">
                          <Button variant="success" onClick={() => verifyClaimCode(claim.code)}>Verify</Button>
                          <ActionMessage tone={actionMessages.verify?.includes("verified") || actionMessages.verify?.includes("দেওয়া") ? "emerald" : "rose"}>
                            {actionMessages.verify}
                          </ActionMessage>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <h2 className="text-xl font-bold">Rules</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl bg-slate-50 p-4">
                    <p className="font-bold">1 paid item = 1 point</p>
                    <p className="mt-1 text-sm text-slate-600">এক order-এ ৫টা item হলে payment confirm করার পর ৫ point যোগ হবে।</p>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-4">
                    <p className="font-bold">{pointsNeededForFreeItem} points = 1 free item</p>
                    <p className="mt-1 text-sm text-slate-600">Customer PIN দিয়ে claim screen খুলবে, staff code verify করবে।</p>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-4">
                    <p className="font-bold">{claimValidMinutes} minute validity</p>
                    <p className="mt-1 text-sm text-slate-600">Claim code expire হলে নতুন code লাগবে।</p>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-4">
                    <p className="font-bold">Point safe</p>
                    <p className="mt-1 text-sm text-slate-600">Success verify না হলে point কাটবে না।</p>
                  </div>
                </div>
              </Card>

              <Card>
                <h2 className="text-xl font-bold">Customer Orders</h2>
                <div className="mt-4 space-y-3">
                  {!searchedPhoneClean && <p className="text-sm text-slate-500">মোবাইল নম্বর দিলে history দেখা যাবে।</p>}
                  {searchedPhoneClean && searchedOrders.length === 0 && <p className="text-sm text-slate-500">এই নম্বরে কোনো order নেই।</p>}
                  {searchedOrders.map((order) => (
                    <div key={order.id} className="rounded-2xl border border-slate-100 p-4">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="font-mono text-sm font-bold">{order.id}</p>
                        <span className={`w-fit rounded-full border px-3 py-1 text-xs font-bold ${statusBadge(order.status)}`}>{String(order.status || "").replace("_", " ")}</span>
                      </div>
                      <p className="mt-2 text-sm text-slate-600">{(order.items || []).map((item) => `${item.name} × ${item.qty}`).join(", ")}</p>
                      <p className="mt-2 text-sm font-bold">{formatMoney(order.total)}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <h2 className="text-xl font-bold">Redemption History</h2>
                <div className="mt-4 space-y-3">
                  {data.redemptions.length === 0 && <p className="text-sm text-slate-500">এখনও কোনো free item redeem হয়নি।</p>}
                  {data.redemptions.map((item) => (
                    <div key={item.id} className="rounded-2xl bg-purple-50 p-4 text-sm">
                      <p className="font-mono font-bold">{item.id}</p>
                      <p className="mt-1">Phone: {item.phone}</p>
                      <p>Points Used: {item.pointsUsed}</p>
                      {item.claimCode && <p>Verified Code: {item.claimCode}</p>}
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        )}

        {tab === "stats" && !adminUnlocked && (
          <AccessLock
            title="Stats Access Locked"
            description="Sales, revenue, and free claim stats দেখতে admin PIN দিন।"
            value={adminPinInput}
            onChange={setAdminPinInput}
            onUnlock={unlockAdmin}
            message={actionMessages.adminLock}
            buttonLabel="Unlock Stats"
          />
        )}

        {tab === "stats" && adminUnlocked && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-bold">Stats</h2>
              <p className="mt-1 text-sm text-slate-600">Payment confirmed sales থেকে daily, weekly, monthly count দেখানো হচ্ছে। Pending payment এখানে count হবে না।</p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <p className="text-sm text-slate-500">Daily Sell Count</p>
                <p className="mt-2 text-3xl font-black">{todayStats.itemCount}</p>
                <p className="mt-1 text-sm text-slate-600">Orders: {todayStats.orderCount}</p>
                <p className="mt-1 text-sm font-bold">Revenue: {formatMoney(todayStats.revenue)}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Weekly Sell Count</p>
                <p className="mt-2 text-3xl font-black">{weeklyStats.itemCount}</p>
                <p className="mt-1 text-sm text-slate-600">Orders: {weeklyStats.orderCount}</p>
                <p className="mt-1 text-sm font-bold">Revenue: {formatMoney(weeklyStats.revenue)}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Monthly Sell Count</p>
                <p className="mt-2 text-3xl font-black">{monthlyStats.itemCount}</p>
                <p className="mt-1 text-sm text-slate-600">Orders: {monthlyStats.orderCount}</p>
                <p className="mt-1 text-sm font-bold">Revenue: {formatMoney(monthlyStats.revenue)}</p>
              </Card>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <p className="text-sm text-slate-500">Daily Free Claims</p>
                <p className="mt-2 text-3xl font-black">{todayFreeClaimStats.claimCount}</p>
                <p className="mt-1 text-sm text-slate-600">Points used: {todayFreeClaimStats.pointsUsed}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Weekly Free Claims</p>
                <p className="mt-2 text-3xl font-black">{weeklyFreeClaimStats.claimCount}</p>
                <p className="mt-1 text-sm text-slate-600">Points used: {weeklyFreeClaimStats.pointsUsed}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">Monthly Free Claims</p>
                <p className="mt-2 text-3xl font-black">{monthlyFreeClaimStats.claimCount}</p>
                <p className="mt-1 text-sm text-slate-600">Points used: {monthlyFreeClaimStats.pointsUsed}</p>
              </Card>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <Card>
                <p className="text-sm text-slate-500">All Time Sold Items</p>
                <p className="mt-2 text-3xl font-black">{allTimeStats.itemCount}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">All Time Paid Orders</p>
                <p className="mt-2 text-3xl font-black">{allTimeStats.orderCount}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">All Time Revenue</p>
                <p className="mt-2 text-3xl font-black">{formatMoney(allTimeStats.revenue)}</p>
              </Card>
              <Card>
                <p className="text-sm text-slate-500">All Time Free Claims</p>
                <p className="mt-2 text-3xl font-black">{allTimeFreeClaimStats.claimCount}</p>
                <p className="mt-1 text-sm text-slate-600">Points used: {allTimeFreeClaimStats.pointsUsed}</p>
              </Card>
            </div>

            <Card>
              <h2 className="text-xl font-bold">Top Selling Items</h2>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-3">Item</th>
                      <th className="py-3">Sold Count</th>
                      <th className="py-3">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSellingItems.length === 0 && (
                      <tr>
                        <td colSpan="3" className="py-8 text-center text-slate-500">No confirmed sales yet.</td>
                      </tr>
                    )}
                    {topSellingItems.map((item) => (
                      <tr key={item.name} className="border-b border-slate-100">
                        <td className="py-3 font-semibold">{item.name}</td>
                        <td className="py-3 font-bold">{item.qty}</td>
                        <td className="py-3 font-bold">{formatMoney(item.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
