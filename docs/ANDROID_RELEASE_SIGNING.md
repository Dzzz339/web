# Подписание Release APK и настройка FCM для Stockeasy Android

Пайплайн [build-android.yml](../.github/workflows/build-android.yml) собирает `./gradlew assembleRelease` и настраивает подпись через `signingConfigs.release` в [android/app/build.gradle](../android/app/build.gradle). Если секреты ещё не заданы, сборка безопасно использует fallback на `signingConfigs.debug`, чтобы CI не падал.

## 1. Создание release-ключа (один раз локально)

```bash
keytool -genkeypair -v \
  -keystore stockeasy-release.keystore \
  -alias stockeasy \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

> Храните `stockeasy-release.keystore` и пароли в надёжном месте и **никогда не коммитьте keystore в Git**.

## 2. Настройка GitHub Actions Secrets

Закодируйте keystore в base64:

```bash
# macOS
base64 -i stockeasy-release.keystore | pbcopy
```

В настройках репозитория **Settings -> Secrets and variables -> Actions** добавьте секреты:

| Секрет | Обязательность | Описание |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Для прод-подписи | Base64-содержимое `.keystore` файла |
| `ANDROID_KEYSTORE_PASSWORD` | Для прод-подписи | Пароль от keystore |
| `ANDROID_KEY_ALIAS` | Для прод-подписи | Alias ключа (например `stockeasy`) |
| `ANDROID_KEY_PASSWORD` | Для прод-подписи | Пароль от alias ключа |
| `ANDROID_GOOGLE_SERVICES_JSON` | Опционально (FCM) | Полное содержимое `google-services.json` из Firebase |

## 3. Обратная совместимость OTA и Push

- После `assembleRelease` workflow публикует и `app-release.apk`, и копию `app-debug.apk` в GitHub Release `latest`, чтобы старые клиенты (v1.3.x) продолжали обновляться без ошибки 404.
- Локальные уведомления (`@capacitor/local-notifications`) работают сразу без Firebase. Когда будет добавлен `ANDROID_GOOGLE_SERVICES_JSON` и настроена отправка FCM на сервере, достаточно передать `window.STOCKEASY_FCM_ENABLED = true` для регистрации FCM-токена.

## 4. Локальная сборка подписанного Release APK

```bash
cd android
ANDROID_KEYSTORE_PATH=../stockeasy-release.keystore \
ANDROID_KEYSTORE_PASSWORD=... \
ANDROID_KEY_ALIAS=stockeasy \
ANDROID_KEY_PASSWORD=... \
./gradlew assembleRelease
```

Или через Gradle-свойства `-PRELEASE_STORE_FILE=... -PRELEASE_STORE_PASSWORD=... -PRELEASE_KEY_ALIAS=... -PRELEASE_KEY_PASSWORD=...`.
