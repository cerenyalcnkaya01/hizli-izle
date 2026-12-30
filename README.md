# Hızlı İzle – 10 Saniyede Video

![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-4285F4?logo=googlechrome&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES2022-F7DF1E?logo=javascript&logoColor=black)
![Version](https://img.shields.io/badge/version-1.6.0-blue)
![License](https://img.shields.io/badge/license-GPL--3.0-green)
![CI](https://github.com/cerenyalcnkaya01/hizli-izle/actions/workflows/ci.yml/badge.svg)

**🌐 Dil / Language:** [🇹🇷 Türkçe](#-türkçe) · [🇬🇧 English](#-english)

---

## 🇹🇷 Türkçe

Uzun videoları **16x hıza kadar** oynatan, **10 saniyelik görsel canvas storyboard özeti** üreten ve **YouTube altyazı çıkarma** ile **sekme ses kaydını (16 kHz WAV) yazıya dökme** özelliklerini destekleyen bir Chrome Manifest V3 eklentisi.

### Özellikler

- **16x Oynatma Hızı:** Desteklenen tüm video oynatıcılarda hız kontrolü.
- **10 Saniyelik Görsel Storyboard:** HTML5 `<canvas>` ile videodan kareler yakalayarak hızlı görsel özet oluşturma.
- **YouTube Altyazı Çıkarma:** Mevcut video altyazılarını doğrudan okuyarak özetleme akışına aktarma.
- **Sekme Ses Kaydı & Transkripsiyon:** `tabCapture` ile sekme sesini **16 kHz WAV** formatında kaydedip seçtiğiniz STT sağlayıcısına gönderme.
- **Çoklu Sağlayıcı & Kullanıcı API Anahtarı:** Kod içinde sabit API anahtarı bulunmaz; tüm STT/LLM anahtarları ve model seçimleri eklenti ayarlar (`options.html`) sayfasından kullanıcı tarafından girilir.

### Kurulum (Geliştirici Modu)

1. Bu depoyu indirin veya klonlayın:
   ```bash
   git clone https://github.com/cerenyalcnkaya01/hizli-izle.git
   ```
2. Chrome'da `chrome://extensions` adresini açın.
3. Sağ üstten **Geliştirici modu** anahtarını açın.
4. **Paketlenmemiş öğe yükle** düğmesine tıklayın ve `hizli-izle` klasörünü seçin.
5. Eklenti simgesinden veya **Ayarlar** sayfasından kendi API anahtarlarınızı yapılandırın.

### Lisans

Bu proje [GNU GPL v3.0](LICENSE) lisansı ile lisanslanmıştır.

---

## 🇬🇧 English

A Chrome Manifest V3 extension that accelerates long videos up to **16x playback speed**, builds a **10-second visual canvas storyboard summary**, extracts **YouTube captions**, and records **tab audio as 16 kHz WAV** for transcription.

### Features

- **16x Playback Acceleration:** Fine-grained playback speed control across video players.
- **10-Second Visual Storyboard:** Captures video frames via HTML5 `<canvas>` for rapid visual summarization.
- **YouTube Caption Extraction:** Reads available captions directly to feed into the summarization pipeline.
- **Tab Audio 16 kHz WAV Transcription:** Captures tab audio via `tabCapture`, encodes it to **16 kHz WAV**, and sends it to your configured STT provider.
- **User-Supplied API Keys:** No hardcoded API keys are shipped; all STT/LLM providers, models, and credentials are configured by the user in `options.html`.

### Installation (Unpacked)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/cerenyalcnkaya01/hizli-izle.git
   ```
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `hizli-izle` directory.
5. Open the extension **Options** page to enter your own API keys.

### License

This project is licensed under the [GNU GPL v3.0](LICENSE) license.
