import { useSyncExternalStore } from 'react'

// The rider app's words. Bangla first (most riders read it best), English one tap away.
export type RiderLang = 'bn' | 'en'

const en = {
  appName: 'Rider',
  today: 'Today',
  scan: 'Scan',
  cash: 'My cash',
  switchLang: 'বাংলা',
  loading: 'Loading…',
  offline: 'No signal. What you record is kept on this phone and sent later.',
  waitingToSend: '{n} waiting to send',
  sendNow: 'Send now',
  retry: 'Try again',
  sending: 'Sending…',
  failedToSend: '{n} could not be sent',
  notRider: 'You are not set up as a rider yet',
  notRiderText: 'Ask the office to add you as a rider in Own Delivery.',
  signOut: 'Sign out',
  out: 'Out now',
  deliveredToday: 'Delivered today',
  returning: 'Going back',
  cashWithYou: 'Cash with you',
  earningsToday: 'Earned today',
  noParcels: 'No parcels for you yet',
  noParcelsText: 'Parcels the office gives you show here.',
  collect: 'Collect ৳{amount}',
  nothingToCollect: 'Nothing to collect',
  attempt: 'Try {n} of {max}',
  nextTry: 'Next try {day}',
  waitingApproval: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Not approved',
  callOffice: 'Call office',
  cancelRequest: 'Cancel request',
  call: 'Call',
  map: 'Map',
  items: 'Items',
  note: 'Note',
  delivered: 'Delivered',
  partial: 'Partly delivered',
  failed: 'Could not deliver',
  onHold: 'Try another day',
  refused: 'Customer refused',
  takePhoto: 'Take a photo',
  photoTaken: 'Photo ready',
  retakePhoto: 'Take again',
  photoNeeded: 'A photo of the parcel with the customer is needed',
  confirmDelivered: 'Collected ৳{amount}. Mark delivered?',
  differentAmount: 'Got a different amount',
  amountReceived: 'Amount received',
  whatKept: 'What did the customer keep?',
  collectNow: 'Collect now',
  reason: 'Why?',
  writeWhat: 'What happened?',
  whichDay: 'Which day?',
  paidCharge: 'Did the customer pay the delivery charge?',
  paidYes: 'Yes, paid the charge',
  chargeReceived: 'Charge received',
  cancelled: 'Request cancelled',
  needsSignal: 'This needs a signal. Try again when you are online.',
  kept: 'Kept',
  paidNo: 'No, nothing paid',
  save: 'Save',
  back: 'Back',
  done: 'Saved',
  queued: 'Saved on this phone. It will be sent when there is a signal.',
  sentForApproval: 'Sent to the office for approval',
  scanTitle: 'Scan a parcel',
  scanHint: 'Scan the code on the label, or type it',
  typeCode: 'Parcel code',
  open: 'Open',
  openCamera: 'Open camera',
  notYours: 'This parcel is not given to you',
  handedOverToday: 'Handed over today',
  collectedToday: 'Collected today',
  lastHandover: 'Last handover: ৳{amount}, {when}',
  returnsWithYou: 'Returns with you',
  noReturns: 'No returns with you',
  unpaidFees: 'Fees owed to you',
  handoverHint: 'Give the cash and the returns to the office. They count it and record it.',
  status: {
    PENDING: 'Waiting', BOOKED: 'Booked', PICKED_UP: 'Picked up', IN_TRANSIT: 'At the hub', OUT_FOR_DELIVERY: 'Out for delivery',
    DELIVERED: 'Delivered', PARTIALLY_DELIVERED: 'Partly delivered', FAILED: 'Not delivered', ON_HOLD: 'On hold',
    RETURNING: 'Going back', RETURNED: 'Returned', CANCELLED: 'Cancelled',
  },
  reasons: {
    CUSTOMER_REFUSED: 'Customer refused', NOT_REACHABLE: 'Customer not reachable', PHONE_OFF: 'Phone off', WRONG_ADDRESS: 'Wrong address',
    ASKED_LATER_DATE: 'Asked for another day', NO_MONEY: 'No money now', DAMAGED: 'Parcel damaged', OTHER: 'Other',
  },
}

export type RiderText = typeof en

const bn: RiderText = {
  appName: 'রাইডার',
  today: 'আজ',
  scan: 'স্ক্যান',
  cash: 'আমার টাকা',
  switchLang: 'English',
  loading: 'লোড হচ্ছে…',
  offline: 'নেটওয়ার্ক নেই। যা লিখছেন তা ফোনে থাকছে, নেটওয়ার্ক এলে পাঠানো হবে।',
  waitingToSend: '{n}টি পাঠানো বাকি',
  sendNow: 'এখন পাঠান',
  retry: 'আবার চেষ্টা করুন',
  sending: 'পাঠানো হচ্ছে…',
  failedToSend: '{n}টি পাঠানো যায়নি',
  notRider: 'আপনাকে এখনো রাইডার হিসেবে যোগ করা হয়নি',
  notRiderText: 'অফিসকে বলুন Own Delivery-তে আপনাকে রাইডার হিসেবে যোগ করতে।',
  signOut: 'সাইন আউট',
  out: 'এখন বাইরে',
  deliveredToday: 'আজ ডেলিভারি',
  returning: 'ফেরত যাচ্ছে',
  cashWithYou: 'আপনার কাছে টাকা',
  earningsToday: 'আজকের আয়',
  noParcels: 'এখনো কোনো পার্সেল নেই',
  noParcelsText: 'অফিস পার্সেল দিলে এখানে দেখাবে।',
  collect: '৳{amount} নিতে হবে',
  nothingToCollect: 'কিছু নিতে হবে না',
  attempt: '{max} বারের মধ্যে {n} নম্বর চেষ্টা',
  nextTry: 'আবার চেষ্টা {day}',
  waitingApproval: 'অনুমোদনের অপেক্ষায়',
  approved: 'অনুমোদিত',
  rejected: 'অনুমোদন হয়নি',
  callOffice: 'অফিসে কল',
  cancelRequest: 'অনুরোধ বাতিল',
  call: 'কল',
  map: 'ম্যাপ',
  items: 'পণ্য',
  note: 'নোট',
  delivered: 'ডেলিভারি হয়েছে',
  partial: 'আংশিক ডেলিভারি',
  failed: 'ডেলিভারি করা যায়নি',
  onHold: 'অন্য দিন',
  refused: 'গ্রাহক নেননি',
  takePhoto: 'ছবি তুলুন',
  photoTaken: 'ছবি তোলা হয়েছে',
  retakePhoto: 'আবার তুলুন',
  photoNeeded: 'গ্রাহকের সাথে পার্সেলের একটি ছবি লাগবে',
  confirmDelivered: '৳{amount} নিয়েছেন। ডেলিভারি হয়েছে চিহ্নিত করবেন?',
  differentAmount: 'অন্য পরিমাণ পেয়েছি',
  amountReceived: 'কত টাকা পেয়েছেন',
  whatKept: 'গ্রাহক কোনগুলো রেখেছেন?',
  collectNow: 'এখন নিতে হবে',
  reason: 'কেন?',
  writeWhat: 'কী হয়েছে?',
  whichDay: 'কোন দিন?',
  paidCharge: 'গ্রাহক কি ডেলিভারি চার্জ দিয়েছেন?',
  paidYes: 'হ্যাঁ, চার্জ দিয়েছেন',
  chargeReceived: 'কত চার্জ পেয়েছেন',
  cancelled: 'অনুরোধ বাতিল হয়েছে',
  needsSignal: 'এর জন্য নেটওয়ার্ক লাগবে। অনলাইনে এসে আবার চেষ্টা করুন।',
  kept: 'রেখেছেন',
  paidNo: 'না, কিছু দেননি',
  save: 'সেভ করুন',
  back: 'ফিরে যান',
  done: 'সেভ হয়েছে',
  queued: 'ফোনে সেভ হয়েছে। নেটওয়ার্ক এলে পাঠানো হবে।',
  sentForApproval: 'অনুমোদনের জন্য অফিসে পাঠানো হয়েছে',
  scanTitle: 'পার্সেল স্ক্যান করুন',
  scanHint: 'লেবেলের কোড স্ক্যান করুন, বা লিখুন',
  typeCode: 'পার্সেল কোড',
  open: 'খুলুন',
  openCamera: 'ক্যামেরা খুলুন',
  notYours: 'এই পার্সেলটি আপনাকে দেওয়া হয়নি',
  handedOverToday: 'আজ জমা দিয়েছেন',
  collectedToday: 'আজ নিয়েছেন',
  lastHandover: 'শেষ জমা: ৳{amount}, {when}',
  returnsWithYou: 'আপনার কাছে ফেরত পার্সেল',
  noReturns: 'কোনো ফেরত পার্সেল নেই',
  unpaidFees: 'আপনার পাওনা ফি',
  handoverHint: 'টাকা আর ফেরত পার্সেল অফিসে দিন। অফিস গুনে রেকর্ড করবে।',
  status: {
    PENDING: 'অপেক্ষায়', BOOKED: 'বুক হয়েছে', PICKED_UP: 'তোলা হয়েছে', IN_TRANSIT: 'হাবে আছে', OUT_FOR_DELIVERY: 'ডেলিভারিতে',
    DELIVERED: 'ডেলিভারি হয়েছে', PARTIALLY_DELIVERED: 'আংশিক ডেলিভারি', FAILED: 'ডেলিভারি হয়নি', ON_HOLD: 'স্থগিত',
    RETURNING: 'ফেরত যাচ্ছে', RETURNED: 'ফেরত গেছে', CANCELLED: 'বাতিল',
  },
  reasons: {
    CUSTOMER_REFUSED: 'গ্রাহক নেননি', NOT_REACHABLE: 'গ্রাহককে পাওয়া যায়নি', PHONE_OFF: 'ফোন বন্ধ', WRONG_ADDRESS: 'ভুল ঠিকানা',
    ASKED_LATER_DATE: 'অন্য দিন চেয়েছেন', NO_MONEY: 'এখন টাকা নেই', DAMAGED: 'পার্সেল নষ্ট', OTHER: 'অন্য কারণ',
  },
}

const TEXTS: Record<RiderLang, RiderText> = { bn, en }
const KEY = 'fullfilio-rider-lang'
const listeners = new Set<() => void>()
let current: RiderLang = (() => {
  try { return localStorage.getItem(KEY) === 'en' ? 'en' : 'bn' } catch { return 'bn' }
})()

export function setRiderLang(lang: RiderLang) {
  current = lang
  try { localStorage.setItem(KEY, lang) } catch { /* the choice lasts this visit */ }
  listeners.forEach((l) => l())
}

/** The rider's language and its words; fill() puts values into a sentence. */
export function useRiderText() {
  const lang = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => current, () => 'bn' as RiderLang)
  return { lang, t: TEXTS[lang], fill, money: (n: number) => money(lang, n), day: (iso: string) => day(lang, iso), digits: (n: number | string) => digits(lang, n) }
}

export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''))
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
export const digits = (lang: RiderLang, n: number | string) => (lang === 'bn' ? String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)]) : String(n))
export const money = (lang: RiderLang, n: number) => Number(n ?? 0).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US', { maximumFractionDigits: 2 })
export const day = (lang: RiderLang, iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
