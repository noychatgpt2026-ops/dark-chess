import 'dart:js_interop';

import 'package:flutter/widgets.dart';

import 'ad_service.dart';

@JS('window.darkChessYandexAds.initialize')
external JSPromise<JSBoolean> _initializeYandexAds();

@JS('window.darkChessYandexAds.markReady')
external void _markYandexGameReady();

@JS('window.darkChessYandexAds.showInterstitial')
external JSPromise<JSBoolean> _showYandexInterstitial();

@JS('window.darkChessYandexAds.showRewardedAd')
external JSPromise<JSBoolean> _showYandexRewardedAd();

@JS('window.darkChessYandexAds.setBannerVisible')
external JSPromise<JSBoolean> _setYandexBannerVisible(JSBoolean visible);

@JS('window.darkChessYandexAds.setGameplayActive')
external void _setYandexGameplayActive(JSBoolean active);

class YandexGamesAdService implements AdService {
  bool _initialized = false;

  @override
  bool get isEnabled => _initialized;

  @override
  Future<void> initialize() async {
    try {
      _initialized = (await _initializeYandexAds().toDart).toDart;
    } catch (_) {
      _initialized = false;
    }
  }

  @override
  Future<void> markReady() async {
    if (_initialized) _markYandexGameReady();
  }

  @override
  Widget buildBanner({required AdPlacement placement}) {
    // Yandex sticky banners are rendered by the platform, not inside Flutter.
    return const SizedBox.shrink();
  }

  @override
  Future<void> setBannerVisible(bool visible) async {
    if (!_initialized) return;
    await _setYandexBannerVisible(visible.toJS).toDart;
  }

  @override
  Future<void> setGameplayActive(bool active) async {
    if (!_initialized) return;
    _setYandexGameplayActive(active.toJS);
  }

  @override
  Future<void> showInterstitial({required AdPlacement placement}) async {
    if (!_initialized || placement != AdPlacement.afterGameInterstitial) return;
    await _showYandexInterstitial().toDart;
  }

  @override
  Future<bool> showRewardedAd() async {
    if (!_initialized) return false;
    try {
      return (await _showYandexRewardedAd().toDart).toDart;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> dispose() async {
    if (_initialized) {
      await _setYandexBannerVisible(false.toJS).toDart;
      _setYandexGameplayActive(false.toJS);
    }
    _initialized = false;
  }
}

AdService createAdService() => YandexGamesAdService();
