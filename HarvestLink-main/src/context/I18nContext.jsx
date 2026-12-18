import { createContext, useContext, useState, useCallback } from 'react';

const LANG_KEY = 'hl_lang';

const TRANSLATIONS = {
  en: {
    farmerPortal: 'Farmer Portal',
    buyerDashboard: 'Buyer Dashboard',
    logisticsAdmin: 'Logistics & Admin',
    logout: 'Logout',
    hubTagline: 'Market Intelligence Hub',
    hubTitle: 'Mandi Prices, Seasonality & Net-Return Discovery',
    commodity: 'Commodity',
    qtyNetReturn: 'Quantity for net return (kg)',
    transportRate: 'Transport rate',
    historicalInterval: 'Historical interval',
    useLocation: 'Use my current location',
    tabOverview: 'Prices & Net Return',
    tabAnalytics: 'Trends & Seasonality',
    tabStorage: 'Storage & Sale Window',
    tabTrade: 'Offers & Orders',
    tabGovernance: 'Verification & Disputes',
    exportCsv: 'Export CSV',
    viewReceipt: 'Trade Receipt',
    printReceipt: 'Print / Save PDF',
    watchlistTitle: 'Price Target Watchlist & Alerts',
    addAlert: 'Set Alert',
    alertTriggered: 'TARGET MET',
    alertWatching: 'WATCHING',
    farmerHeading: 'Farmer Produce Listing',
    listProduceBtn: 'List Produce',
    voiceBtn: 'Speak Crop & Quantity',
    cropLabel: 'Select Crop',
    qtyLabel: 'Quantity (kg)',
    priceLabel: 'Expected Price (₹/kg)',
  },
  mr: {
    farmerPortal: 'शेतकरी पोर्टल',
    buyerDashboard: 'खरेदीदार डॅशबोर्ड',
    logisticsAdmin: 'लॉजिस्टिक्स व प्रशासन',
    logout: 'बाहेर पडा',
    hubTagline: 'बाजार माहिती केंद्र',
    hubTitle: 'मंडी भाव, हंगामी कल आणि निव्वळ नफा विश्लेषण',
    commodity: 'पिक / कमोडिटी',
    qtyNetReturn: 'निव्वळ परताव्यासाठी प्रमाण (किलो)',
    transportRate: 'वाहतूक दर',
    historicalInterval: 'ऐतिहासिक कालावधी',
    useLocation: 'माझे सध्याचे स्थान वापरा',
    tabOverview: 'बाजारभाव व निव्वळ नफा',
    tabAnalytics: 'कल व हंगामी विश्लेषण',
    tabStorage: 'साठवणूक व विक्री वेळ',
    tabTrade: 'ऑफर व ऑर्डर्स',
    tabGovernance: 'पडताळणी व तक्रारी',
    exportCsv: 'CSV डाउनलोड करा',
    viewReceipt: 'व्यवहार पावती',
    printReceipt: 'प्रिंट / PDF जतन करा',
    watchlistTitle: 'भाव लक्ष्य सूचना (वॉचलिस्ट)',
    addAlert: 'सूचना सेट करा',
    alertTriggered: 'लक्ष्य गाठले',
    alertWatching: 'निरीक्षण सुरू',
    farmerHeading: 'शेतमाल विक्री नोंदणी',
    listProduceBtn: 'माल नोंदवा',
    voiceBtn: 'बोलून पिक व प्रमाण सांगा',
    cropLabel: 'पिक निवडा',
    qtyLabel: 'प्रमाण (किलो)',
    priceLabel: 'अपेक्षित दर (₹/किलो)',
  },
  hi: {
    farmerPortal: 'किसान पोर्टल',
    buyerDashboard: 'खरीदार डैशबोर्ड',
    logisticsAdmin: 'लॉजिस्टिक्स व एडमिन',
    logout: 'लॉग आउट',
    hubTagline: 'बाज़ार इंटेलिजेंस हब',
    hubTitle: 'मंडी भाव, मौसमी रुझान और शुद्ध मुनाफा खोज',
    commodity: 'फसल / कमोडिटी',
    qtyNetReturn: 'शुद्ध रिटर्न के लिए मात्रा (किग्रा)',
    transportRate: 'परिवहन दर',
    historicalInterval: 'ऐतिहासिक अंतराल',
    useLocation: 'मेरा वर्तमान स्थान उपयोग करें',
    tabOverview: 'भाव व शुद्ध मुनाफा',
    tabAnalytics: 'रुझान व मौसमी विश्लेषण',
    tabStorage: 'भंडारण व बिक्री समय',
    tabTrade: 'ऑफ़र व ऑर्डर',
    tabGovernance: 'सत्यापन व शिकायतें',
    exportCsv: 'CSV डाउनलोड करें',
    viewReceipt: 'व्यापार रसीद',
    printReceipt: 'प्रिंट / PDF सहेजें',
    watchlistTitle: 'लक्ष्य मूल्य अलर्ट (वॉचलिस्ट)',
    addAlert: 'अलर्ट जोड़ें',
    alertTriggered: 'लक्ष्य पूरा',
    alertWatching: 'निगरानी में',
    farmerHeading: 'फसल बिक्री लिस्टिंग',
    listProduceBtn: 'फसल लिस्ट करें',
    voiceBtn: 'बोलकर फसल व मात्रा दर्ज करें',
    cropLabel: 'फसल चुनें',
    qtyLabel: 'मात्रा (किग्रा)',
    priceLabel: 'अपेक्षित भाव (₹/किग्रा)',
  },
};

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    const saved = localStorage.getItem(LANG_KEY);
    return TRANSLATIONS[saved] ? saved : 'en';
  });

  const setLang = useCallback((nextLang) => {
    const valid = TRANSLATIONS[nextLang] ? nextLang : 'en';
    localStorage.setItem(LANG_KEY, valid);
    setLangState(valid);
  }, []);

  const t = useCallback((key) => {
    return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en[key] ?? key;
  }, [lang]);

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      lang: 'en',
      setLang: () => {},
      t: (key) => TRANSLATIONS.en[key] ?? key,
    };
  }
  return ctx;
}
