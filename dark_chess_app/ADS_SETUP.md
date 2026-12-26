# Рекламная система

## Платформы

- Yandex Games (Web): используется платформенный SDK YaGames из /sdk.js. Sticky-баннер настраивается в кабинете Yandex Games; полноэкранная и вознаграждаемая реклама вызываются через SDK.
- Android, включая сборку для RuStore, и iOS: используется Flutter-плагин yandex_mobileads 8.8.x. RuStore здесь является магазином распространения Android-сборки, а не отдельным SDK для показа рекламы внутри приложения.

## Тестирование

В debug-сборках Android/iOS автоматически используются demo placements:

- demo-banner-yandex
- demo-interstitial-yandex
- demo-rewarded-yandex

В release-сборках demo placements не используются. Если реальные ID не переданы, мобильная реклама остаётся выключенной.

## Production ID

Создайте в кабинете Рекламной сети Яндекса три рекламных места: banner, interstitial и rewarded. Передавайте их при сборке через параметры dart-define:

```powershell
flutter build apk --release `
  --dart-define=YANDEX_AD_BANNER_ID=R-M-BANNER_ID `
  --dart-define=YANDEX_AD_INTERSTITIAL_ID=R-M-INTERSTITIAL_ID `
  --dart-define=YANDEX_AD_REWARDED_ID=R-M-REWARDED_ID
```

Для iOS используйте те же параметры с flutter build ios --release.
Не добавляйте реальные ID в исходный код или публичный репозиторий.

## Приватность

Мобильный адаптер по умолчанию передаёт setUserConsent(false), отключает сбор геолокации и удаляет разрешение Android Advertising ID из итогового манифеста. Age-restricted режим на Android можно включить параметром YANDEX_ADS_AGE_RESTRICTED=true, если приложение действительно ориентировано на детей младше 13 лет.

Перед релизом отдельно проверьте возрастную аудиторию, применимые требования к рекламе, политику конфиденциальности и настройки согласия для регионов распространения.

## Места показа

- Banner — только в лобби.
- Interstitial — после того, как игрок сам покидает завершённую партию и возвращается к списку партий. На финальной доске автоматического показа нет.
- Rewarded — общий метод AdService.showRewardedAd() возвращает true только после подтверждения награды SDK. Выдачу косметического предмета нужно связать с этим результатом после появления системы инвентаря/косметики.