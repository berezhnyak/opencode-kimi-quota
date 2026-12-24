# opencode-kimi-quota (Русская версия)

[English README](README.md)

Компактный GUI-плагин для **OpenCode Desktop**, который показывает остаток подписки **Kimi For Coding** (Moonshot AI) в виде маленького кольца `K` в шапке сессии и всплывающей карточки с деталями.

![Виджет в OpenCode Desktop](docs/screenshot.png)

## Возможности

- Кольцо-индикатор в `session.header` рядом со стандартным счётчиком контекста:
  - 🟢 зелёный — осталось больше 40%;
  - 🟡 жёлтый — от 15% до 40%;
  - 🔴 красный — меньше 15%.
- **Наведение мыши** открывает карточку, **клик ЛКМ** закрепляет/скрывает её. `Esc` или клик вне карточки закрывает её.
- Показывает лимиты **`5h`** и **`Monthly`** (а также **`Weekly`**, если API вернуло 7-дневное окно), баланс **Extra Usage**, таймеры сброса и **местное время сброса** (`Resets in 2h 48m (at 02:25)`).
- **`Updated`** внизу карточки и время сброса вычисляются на сервере в системном часовом поясе компьютера, поэтому не сбиваются на UTC внутри JS-песочницы GUI.
- Интерфейс на английском, автообновление каждые 60 секунд + ручная кнопка **Refresh**.

## Установка

Через OpenCode CLI (прописывает плагин в глобальный конфиг):

```bash
opencode plugin add github:berezhnyak/opencode-kimi-quota
```

Или закреплённо на версии-теге:

```bash
opencode plugin add github:berezhnyak/opencode-kimi-quota#v0.1.0
```

Далее в **OpenCode Desktop**:
1. Открой **Settings → Extensions → Plugins**.
2. В строке **Kimi Quota** подтверди разрешения (**Approve**). Плагин запрашивает `server-write` — на контракте `1.21` это право нужно для вызова своего серверного RPC; плагин делает только чтение данных с официального API Kimi.
3. Нажми **Reload** (или переключи сессию).

Требования: OpenCode V2 Desktop (контракт `1.21+`, проверено на `2.6.x` / Desktop `2.6.6`) и подключённый провайдер **Kimi For Coding** через `/connect` (`kimi.ai` или `kimi.com`).

## Приватность

- Ключ Kimi читается только серверной частью через `ctx.integration.connection` встроенного хранилища OpenCode. Он не передаётся в GUI, не логируется и не сохраняется в файлы плагина.
- Единственные исходящие запросы — `GET /usages` и `GET /me` на официальный API Kimi (`api.kimi.ai` или `api.kimi.com`).

## Обновление и удаление

Установка из GitHub без тега закрепляется на текущем коммите. Чтобы обновиться до последней версии:

```bash
opencode plugin remove github:berezhnyak/opencode-kimi-quota
opencode plugin add github:berezhnyak/opencode-kimi-quota
```

После обновления нажми **Reload** в **Settings → Extensions → Plugins** и подтверди новый хеш файлов.

Полное удаление:

```bash
opencode plugin remove github:berezhnyak/opencode-kimi-quota
```

## Лицензия

MIT — см. [LICENSE](LICENSE).
