package com.example.energy

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

const val EXTRA_NEW_PROFILE = "new_profile"
private const val REQ_RINGTONE = 1001
private const val STATE_SOUND_ENABLED = "state_sound_enabled"
private const val STATE_SOUND_URI = "state_sound_uri"
private const val STATE_COUNTDOWN_ENABLED = "state_countdown_enabled"

// Экран настроек: обновление приложения, управление профилями адресов,
// тема оформления, интервал обновления, шкала 24/12 ч, адрес профиля и звук изменения графика.
class SettingsActivity : Activity() {
    private val intervals = listOf(15, 30, 60)
    private val themeModes = ThemeMode.values().toList()
    private val nameItems = HashMap<AutoCompleteTextView, List<Named>>()

    private var profiles: List<AddressProfile> = emptyList()
    private lateinit var editing: AddressProfile
    private var isNewProfile = false
    private var cachedCities: List<Named>? = null
    private var loadedCity = -1
    private var loadedStreet = -1
    private var addressLoaded = false
    private var addressReqId = 0
    private var queueReqId = 0
    private var loadedHouseQueuesId = -1
    private var loadedHouseQueues: AddressQueues? = null
    private var preferredGpvOptions: List<Named?> = listOf(null)
    private var selectedPreferredGpv: Named? = null
    private var updatingPreferredSpinner = false
    private var saving = false
    private var appliedDark = false
    private var selectedSoundUri = ""

    private lateinit var status: TextView
    private lateinit var checkBtn: Button
    private lateinit var updateBtn: Button
    private lateinit var profileSp: Spinner
    private lateinit var addProfileBtn: Button
    private lateinit var deleteProfileBtn: Button
    private lateinit var profileNameInput: EditText
    private lateinit var themeSp: Spinner
    private lateinit var intervalSp: Spinner
    private lateinit var modeSp: Spinner
    private lateinit var citySearch: AutoCompleteTextView
    private lateinit var streetSearch: AutoCompleteTextView
    private lateinit var houseSearch: AutoCompleteTextView
    private lateinit var currentLabel: TextView
    private lateinit var preferredGpvRow: LinearLayout
    private lateinit var preferredGpvSp: Spinner
    private lateinit var countdownSwitch: Switch
    private lateinit var soundSwitch: Switch
    private lateinit var soundPickBtn: Button
    private lateinit var soundTestBtn: Button
    private lateinit var saveBtn: Button

    override fun onCreate(b: Bundle?) {
        appliedDark = applyAppTheme(this)
        super.onCreate(b)

        profiles = loadProfiles(this)
        editing = activeProfile(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 32, 32, 32)
        }

        status = TextView(this).apply { textSize = 13f }
        root.addView(status)

        val btnRow = row(root)
        checkBtn = Button(this).apply {
            text = "Проверить"
            setOnClickListener { checkNow() }
        }
        updateBtn = Button(this).apply {
            text = "Обновить"
            setOnClickListener { installNow() }
        }
        btnRow.addView(checkBtn, weightedBy(1f))
        btnRow.addView(updateBtn, weightedBy(1f))

        root.addView(sectionLabel("Профиль адреса"))

        profileSp = Spinner(this)
        profileSp.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, pos: Int, id: Long) {
                if (isNewProfile && pos == profiles.size) return
                val selected = profiles.getOrNull(pos) ?: return
                if (!isNewProfile && selected.id == editing.id) return
                selectExistingProfile(selected)
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
        root.addView(profileSp, matchWrap())

        val profBtns = row(root)
        addProfileBtn = Button(this).apply {
            text = "+ Новый"
            setOnClickListener { startNewProfile() }
        }
        deleteProfileBtn = Button(this).apply {
            text = "Удалить"
            setOnClickListener { confirmDeleteProfile() }
        }
        profBtns.addView(addProfileBtn, weightedBy(1f))
        profBtns.addView(deleteProfileBtn, weightedBy(1f))

        profileNameInput = EditText(this).apply {
            hint = "Название профиля (напр. Дом, Работа)"
            setSingleLine(true)
            textSize = 14f
        }
        root.addView(profileNameInput, matchWrap())

        val themeRow = row(root)
        themeRow.addView(rowLabel("Тема"), weightedBy(1f))
        themeSp = Spinner(this)
        themeSp.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, themeModes.map { it.label }
        )
        themeRow.addView(themeSp, weightedBy(1f))

        val intRow = row(root)
        intRow.addView(rowLabel("Обновлять каждые, мин"), weightedBy(1f))
        intervalSp = Spinner(this)
        intervalSp.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, intervals.map { it.toString() }
        )
        intRow.addView(intervalSp, weightedBy(1f))

        val modeRow = row(root)
        modeRow.addView(rowLabel("Шкала"), weightedBy(1f))
        modeSp = Spinner(this)
        modeSp.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, listOf("24 часа", "12 часов")
        )
        modeRow.addView(modeSp, weightedBy(1f))

        citySearch = search("Населённый пункт")
        root.addView(citySearch, matchWrap())

        val addrRow = row(root)
        streetSearch = search("Улица")
        houseSearch = search("Дом")
        addrRow.addView(streetSearch, weightedBy(2f))
        addrRow.addView(houseSearch, weightedBy(1f))

        currentLabel = TextView(this).apply {
            textSize = 13f
            setPadding(0, 16, 0, 12)
        }
        root.addView(currentLabel)

        preferredGpvRow = row(root).apply { visibility = View.GONE }
        preferredGpvRow.addView(rowLabel("Предпочтительная ГПВ"), weightedBy(1f))
        preferredGpvSp = Spinner(this)
        preferredGpvSp.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, pos: Int, id: Long) {
                if (updatingPreferredSpinner) return
                selectedPreferredGpv = preferredGpvOptions.getOrNull(pos)
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
        preferredGpvRow.addView(preferredGpvSp, weightedBy(1f))

        root.addView(sectionLabel("Обратный отсчёт"))

        val countdownToggleRow = row(root)
        countdownToggleRow.addView(rowLabel("Показывать время до смены света"), weightedBy(1f))
        countdownSwitch = Switch(this)
        countdownSwitch.isChecked =
            b?.getBoolean(STATE_COUNTDOWN_ENABLED, isCountdownEnabled(this))
                ?: isCountdownEnabled(this)
        countdownToggleRow.addView(countdownSwitch)

        root.addView(sectionLabel("Звук при изменении графика"))

        val soundToggleRow = row(root)
        soundToggleRow.addView(rowLabel("Звуковой сигнал"), weightedBy(1f))
        soundSwitch = Switch(this)
        soundToggleRow.addView(soundSwitch)

        val soundPickRow = row(root).apply { setPadding(0, 0, 0, 16) }
        soundPickRow.addView(
            rowLabel("Мелодия").apply { setPadding(0, 0, 12, 0) },
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        soundPickBtn = Button(this).apply {
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setOnClickListener { pickSound() }
        }
        soundPickRow.addView(soundPickBtn, weightedBy(1f))
        soundTestBtn = Button(this).apply {
            text = "Тест"
            isAllCaps = false
            setOnClickListener { testSound() }
        }
        soundPickRow.addView(
            soundTestBtn,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { setMargins(4, 4, 0, 4) }
        )

        selectedSoundUri = b?.getString(STATE_SOUND_URI) ?: soundUriString(this)
        val soundEnabled = b?.getBoolean(STATE_SOUND_ENABLED, isSoundEnabled(this)) ?: isSoundEnabled(this)
        soundSwitch.isChecked = soundEnabled
        soundSwitch.setOnCheckedChangeListener { _, checked ->
            if (!checked) stopSoundAlert()
            updateSoundControls(checked)
        }
        updateSoundControls(soundEnabled)

        saveBtn = Button(this).apply {
            text = "Сохранить"
            setOnClickListener { save() }
        }
        root.addView(saveBtn, matchWrap())

        setContentView(ScrollView(this).apply { addView(root) })

        onSelect(citySearch) { n ->
            if (n.id != loadedCity) {
                loadedCity = n.id
                loadedStreet = -1
                loadedHouseQueuesId = -1
                loadedHouseQueues = null
                refreshPreferredGpvSpinner()
                loadStreets(n.id)
            }
        }
        onSelect(streetSearch) { n ->
            if (n.id != loadedStreet) {
                loadedStreet = n.id
                loadedHouseQueuesId = -1
                loadedHouseQueues = null
                refreshPreferredGpvSpinner()
                loadHouses(n.id)
            }
        }
        onSelect(houseSearch) { n ->
            if (n.id != loadedHouseQueuesId) {
                if (n.id != editing.houseId) {
                    selectedPreferredGpv = null
                }
                loadHouseQueuesPreview(n.id)
            }
        }

        renderStatus()
        refreshProfileSpinner()
        bindProfileToForm(editing)
        if (b == null && intent.getBooleanExtra(EXTRA_NEW_PROFILE, false)) {
            startNewProfile()
        } else {
            loadAddressForEditing(editing)
        }
    }

    override fun onResume() {
        super.onResume()
        if (isDarkTheme(this) != appliedDark) {
            recreate()
            return
        }
        renderStatus()
    }

    override fun onStop() {
        super.onStop()
        stopSoundAlert()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_SOUND_ENABLED, soundSwitch.isChecked)
        outState.putString(STATE_SOUND_URI, selectedSoundUri)
        outState.putBoolean(STATE_COUNTDOWN_ENABLED, countdownSwitch.isChecked)
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_RINGTONE && resultCode == RESULT_OK) {
            val uri = pickedRingtoneUri(data)
            if (uri != null) {
                selectedSoundUri = normalizeSoundUri(uri.toString())
                soundPickBtn.text = soundTitle(this, selectedSoundUri)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun pickedRingtoneUri(data: Intent?): Uri? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
        } else {
            data?.getParcelableExtra<Uri>(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
        }

    private fun updateSoundControls(enabled: Boolean) {
        val alpha = if (enabled) 1f else 0.5f
        soundPickBtn.isEnabled = enabled
        soundPickBtn.alpha = alpha
        soundPickBtn.text = soundTitle(this, selectedSoundUri)
        soundTestBtn.isEnabled = enabled
        soundTestBtn.alpha = alpha
    }

    private fun testSound() {
        if (isSilentMode(this)) {
            toast("Телефон в беззвучном режиме")
            return
        }
        if (!playSoundPreview(this, selectedSoundUri)) {
            toast("Не удалось воспроизвести звук")
        }
    }

    private fun pickSound() {
        stopSoundAlert()
        val currentUri = resolveSoundUri(selectedSoundUri)
        val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
            putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_NOTIFICATION)
            putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Звук изменения графика")
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
            putExtra(RingtoneManager.EXTRA_RINGTONE_DEFAULT_URI, defaultNotificationSoundUri())
            putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, currentUri)
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQ_RINGTONE)
        } catch (_: ActivityNotFoundException) {
            toast("Не удалось открыть выбор звука")
        }
    }

    private fun sectionLabel(title: String) = TextView(this).apply {
        text = title
        textSize = 14f
        setPadding(0, 18, 0, 4)
    }

    private fun rowLabel(title: String) = TextView(this).apply {
        text = title
        textSize = 14f
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun row(root: LinearLayout): LinearLayout {
        val r = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        root.addView(r, matchWrap())
        return r
    }

    private fun matchWrap() = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
    )

    private fun weightedBy(w: Float) =
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, w).apply {
            setMargins(4, 4, 4, 4)
        }

    // Подпись поля — подсказка внутри самого поля, чтобы экономить высоту
    private fun search(h: String): AutoCompleteTextView = AutoCompleteTextView(this).apply {
        hint = h
        threshold = 1
        setSingleLine(true)
        textSize = 14f
    }

    private fun toast(msg: String) {
        if (!isFinishing && !isDestroyed) {
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
        }
    }

    private fun refreshProfileSpinner() {
        val labels = profiles.map { it.displayName() }.toMutableList()
        val selectedIndex = if (isNewProfile) {
            labels.add("Новый профиль")
            labels.lastIndex
        } else {
            profiles.indexOfFirst { it.id == editing.id }.coerceAtLeast(0)
        }
        profileSp.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, labels
        )
        profileSp.setSelection(selectedIndex, false)
        deleteProfileBtn.isEnabled = isNewProfile || profiles.size > 1
    }

    private fun bindProfileToForm(p: AddressProfile) {
        profileNameInput.setText(p.name)
        themeSp.setSelection(themeModes.indexOf(p.theme).coerceAtLeast(0))
        intervalSp.setSelection(intervals.indexOf(p.intervalMin).coerceAtLeast(0))
        modeSp.setSelection(if (p.mode12) 1 else 0)
        selectedPreferredGpv = if (p.preferredGpvId >= 0) {
            Named(p.preferredGpvId, p.preferredGpvName.ifEmpty { "#${p.preferredGpvId}" })
        } else {
            null
        }
        loadedHouseQueuesId = -1
        loadedHouseQueues = null
        queueReqId++
        renderCurrent(p)
        refreshPreferredGpvSpinner()
        if (p.houseId >= 0) {
            loadHouseQueuesPreview(p.houseId)
        }
        deleteProfileBtn.isEnabled = isNewProfile || profiles.size > 1
    }

    private fun loadHouseQueuesPreview(houseId: Int) {
        val reqId = ++queueReqId
        loadedHouseQueuesId = houseId
        loadedHouseQueues = null
        Thread {
            val q = try {
                fetchAddressQueues(houseId)
            } catch (_: Exception) {
                null
            }
            runOnUiThread {
                if (isFinishing || isDestroyed || reqId != queueReqId) return@runOnUiThread
                loadedHouseQueues = q
                if (q != null && selectedPreferredGpv != null) {
                    q.gpvQueues.firstOrNull { it.id == selectedPreferredGpv!!.id }?.let { fresh ->
                        selectedPreferredGpv = fresh
                    }
                }
                refreshPreferredGpvSpinner()
            }
        }.start()
    }

    private fun refreshPreferredGpvSpinner() {
        val available = loadedHouseQueues?.gpvQueues.orEmpty()
        val pref = selectedPreferredGpv
        val shouldShow = available.size > 1 || pref != null
        preferredGpvRow.visibility = if (shouldShow) View.VISIBLE else View.GONE
        if (!shouldShow) return

        val options = ArrayList<Named?>()
        val labels = ArrayList<String>()
        options.add(null)
        labels.add("Нет (авто)")
        available.forEach { q ->
            options.add(q)
            labels.add(q.name)
        }
        if (pref != null && available.none { it.id == pref.id }) {
            options.add(pref)
            val suffix = if (loadedHouseQueues != null) " (сейчас нет у дома)" else ""
            labels.add("${pref.name}$suffix")
        }

        preferredGpvOptions = options
        val selIdx = if (pref == null) 0 else options.indexOfFirst { it?.id == pref.id }.coerceAtLeast(0)
        updatingPreferredSpinner = true
        preferredGpvSp.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, labels
        )
        preferredGpvSp.setSelection(selIdx, false)
        updatingPreferredSpinner = false
    }

    private fun selectExistingProfile(selected: AddressProfile) {
        val wasNew = isNewProfile
        isNewProfile = false
        editing = selected
        if (wasNew) refreshProfileSpinner()
        bindProfileToForm(editing)
        loadAddressForEditing(editing)
    }

    private fun startNewProfile() {
        editing = newEmptyProfile(editing)
        isNewProfile = true
        refreshProfileSpinner()
        bindProfileToForm(editing)
        loadedCity = -1
        loadedStreet = -1
        addressReqId++
        val cities = cachedCities
        if (cities != null) {
            addressLoaded = true
            fillSearch(citySearch, cities, -1)
            fillSearch(streetSearch, emptyList(), -1)
            fillSearch(houseSearch, emptyList(), -1)
        } else {
            loadAddressForEditing(editing)
        }
        profileNameInput.requestFocus()
    }

    private fun confirmDeleteProfile() {
        if (isNewProfile) {
            selectExistingProfile(activeProfile(this))
            return
        }
        if (profiles.size <= 1) return
        val target = editing
        AlertDialog.Builder(this)
            .setTitle("Удалить профиль?")
            .setMessage("Профиль «${target.displayName()}» будет удалён.")
            .setPositiveButton("Удалить") { _, _ ->
                clearBaselineGpvId(this, target.id)
                val next = deleteProfile(this, target.id)
                profiles = loadProfiles(this)
                editing = next
                isNewProfile = false
                refreshProfileSpinner()
                bindProfileToForm(editing)
                loadAddressForEditing(editing)
                schedule(this)
                updateAll(this)
                val appCtx = applicationContext
                markRefreshStarted()
                Thread {
                    val ok = if (needsScheduleRefresh(appCtx)) {
                        refreshSchedule(appCtx)
                    } else {
                        refreshProfileQueues(appCtx, next.id)
                        refreshEmergency(appCtx, next.houseId)
                    }
                    if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
                    updateAll(appCtx)
                }.start()
                toast("Профиль удалён")
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun renderStatus() {
        val local = installedBuild(this)
        val remote = prefs(this).getInt("remote_build", 0)
        val upd = when {
            remote == 0 -> "обновления не проверялись"
            remote > local -> "доступна сборка $remote"
            else -> "последняя версия"
        }
        status.text = "Версия ${installedVersionName(this)} (сборка $local): $upd"
        updateBtn.isEnabled = remote > local
    }

    private fun renderCurrent(p: AddressProfile) {
        if (p.houseLabel.isEmpty()) {
            currentLabel.text = "Адрес не выбран: ГПВ и ГАВ не определены"
        } else {
            val gpv = p.gpvName.ifEmpty { "—" }
            val gav = p.gavName.ifEmpty { "—" }
            val prefPart = if (p.preferredGpvId >= 0) {
                val pName = p.preferredGpvName.ifEmpty { "#${p.preferredGpvId}" }
                " (предпочт.: $pName)"
            } else {
                ""
            }
            currentLabel.text = "Адрес: ${p.houseLabel}\nГПВ $gpv$prefPart · ГАВ $gav"
        }
    }

    // Сохранённый адрес выбранного профиля: город → улица → дом
    private fun loadAddressForEditing(p: AddressProfile) {
        val savedCity = p.cityId
        val savedStreet = p.streetId
        val savedHouse = p.houseId
        loadedCity = savedCity
        loadedStreet = savedStreet
        addressLoaded = false
        val reqId = ++addressReqId
        val existingCities = cachedCities
        Thread {
            try {
                val cities = existingCities ?: fetchCities()
                val streets = if (savedCity >= 0) fetchStreets(savedCity) else emptyList()
                val houses = if (savedStreet >= 0) fetchHouses(savedStreet) else emptyList()
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    cachedCities = cities
                    addressLoaded = true
                    fillSearch(citySearch, cities, savedCity)
                    fillSearch(streetSearch, streets, savedStreet)
                    fillSearch(houseSearch, houses, savedHouse)
                }
            } catch (_: Exception) {
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    toast("Не удалось загрузить адреса")
                }
            }
        }.start()
    }

    private fun loadStreets(cityId: Int) {
        val reqId = ++addressReqId
        Thread {
            try {
                val streets = fetchStreets(cityId)
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    fillSearch(houseSearch, emptyList(), -1)
                    fillSearch(streetSearch, streets, -1)
                }
            } catch (_: Exception) {
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    toast("Не удалось загрузить улицы")
                }
            }
        }.start()
    }

    private fun loadHouses(streetId: Int) {
        val reqId = ++addressReqId
        Thread {
            try {
                val houses = fetchHouses(streetId)
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    fillSearch(houseSearch, houses, -1)
                }
            } catch (_: Exception) {
                runOnUiThread {
                    if (isFinishing || isDestroyed || reqId != addressReqId) return@runOnUiThread
                    toast("Не удалось загрузить дома")
                }
            }
        }.start()
    }

    private fun fillSearch(v: AutoCompleteTextView, items: List<Named>, selectedId: Int) {
        nameItems[v] = items
        v.setAdapter(ArrayAdapter(this, android.R.layout.simple_dropdown_item_1line, items.map { it.name }))
        v.setText(items.firstOrNull { it.id == selectedId }?.name ?: "", false)
    }

    // Точное совпадение по названию, иначе первый пункт, который начинается с введённого текста
    private fun resolve(v: AutoCompleteTextView, text: String): Named? {
        val items = nameItems[v] ?: return null
        val t = text.trim()
        if (t.isEmpty()) return null
        return items.firstOrNull { it.name.equals(t, ignoreCase = true) }
            ?: items.firstOrNull { it.name.startsWith(t, ignoreCase = true) }
    }

    private fun chosen(v: AutoCompleteTextView): Named? = resolve(v, v.text.toString())

    // Выбор из списка или уход с поля с введённым текстом
    private fun onSelect(v: AutoCompleteTextView, action: (Named) -> Unit) {
        v.setOnItemClickListener { _, _, pos, _ ->
            val name = v.adapter.getItem(pos).toString()
            resolve(v, name)?.let(action)
        }
        v.setOnFocusChangeListener { _, has ->
            if (!has) resolve(v, v.text.toString())?.let(action)
        }
    }

    private fun checkNow() {
        checkBtn.isEnabled = false
        status.text = "Проверяю…"
        Thread {
            val res = checkForUpdateDetailed(applicationContext)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                checkBtn.isEnabled = true
                if (res.info == null) {
                    val reason = res.error?.let { " ($it)" } ?: ""
                    toast("Не удалось проверить обновления$reason")
                }
                renderStatus()
            }
        }.start()
    }

    private fun installNow() {
        val url = prefs(this).getString("remote_url", null) ?: return
        // Без этого разрешения Android не даст установить APK; открываем нужный экран
        if (!packageManager.canRequestPackageInstalls()) {
            toast("Разрешите установку для приложения, затем нажмите кнопку ещё раз")
            startActivity(Intent("android.settings.MANAGE_UNKNOWN_APP_SOURCES", Uri.parse("package:$packageName")))
            return
        }
        updateBtn.isEnabled = false
        status.text = "Загрузка обновления…"
        Thread {
            try {
                val uri = downloadApk(applicationContext, url)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    try {
                        startActivity(installIntent(uri))
                    } catch (_: ActivityNotFoundException) {
                        toast("Нет приложения для установки APK")
                    }
                    renderStatus()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    toast("Не удалось загрузить обновление (${describeUpdateError(e)})")
                    renderStatus()
                }
            }
        }.start()
    }

    private fun save() {
        if (saving) return

        val profileName = profileNameInput.text.toString().trim()
        val theme = themeModes[themeSp.selectedItemPosition]
        val intervalMin = intervals[intervalSp.selectedItemPosition]
        val mode12 = modeSp.selectedItemPosition == 1
        val city = chosen(citySearch)
        val street = chosen(streetSearch)
        val house = chosen(houseSearch)

        // Если справочники ещё не загрузились (например, нет сети) — сохраняем настройки профиля, не затирая старый адрес
        if (!addressLoaded && editing.houseId >= 0) {
            val updated = editing.copy(
                name = profileName,
                preferredGpvId = selectedPreferredGpv?.id ?: -1,
                preferredGpvName = selectedPreferredGpv?.name ?: "",
                intervalMin = intervalMin,
                mode12 = mode12,
                theme = theme
            )
            upsertProfile(this, updated, makeActive = true)
            finishSave(updated)
            return
        }

        // Дом не выбран — адрес сбрасывается, остальные настройки профиля сохраняются
        if (house == null) {
            clearBaselineGpvId(this, editing.id)
            val updated = editing.copy(
                name = profileName,
                cityId = -1,
                streetId = -1,
                houseId = -1,
                houseLabel = "",
                gpvId = -1,
                gpvName = "",
                preferredGpvId = -1,
                preferredGpvName = "",
                gavId = -1,
                gavName = "",
                intervalMin = intervalMin,
                mode12 = mode12,
                theme = theme
            )
            upsertProfile(this, updated, makeActive = true)
            finishSave(updated)
            return
        }

        val changedHouse = house.id != editing.houseId
        val cityId = city?.id ?: -1
        val streetId = street?.id ?: -1
        val label = if (street != null) "${street.name}, ${house.name}" else house.name

        if (!changedHouse) {
            var updated = editing.copy(
                name = profileName,
                cityId = cityId,
                streetId = streetId,
                houseId = house.id,
                houseLabel = label,
                preferredGpvId = selectedPreferredGpv?.id ?: -1,
                preferredGpvName = selectedPreferredGpv?.name ?: "",
                intervalMin = intervalMin,
                mode12 = mode12,
                theme = theme
            )
            val cachedQ = if (loadedHouseQueuesId == house.id) loadedHouseQueues else null
            if (cachedQ != null) {
                updated = applyAddressQueues(updated, cachedQ)
            }
            upsertProfile(this, updated, makeActive = true)
            finishSave(updated)
            return
        }

        val preloadedQ = if (loadedHouseQueuesId == house.id) loadedHouseQueues else null
        if (preloadedQ != null) {
            saveNewHouseWithQueues(
                profileName, cityId, streetId, house.id, label,
                intervalMin, mode12, theme, preloadedQ, selectedPreferredGpv
            )
            return
        }

        saving = true
        saveBtn.isEnabled = false
        saveBtn.text = "Сохраняю…"

        Thread {
            val q: AddressQueues? = try {
                fetchAddressQueues(house.id)
            } catch (_: Exception) {
                null
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                saving = false
                saveBtn.isEnabled = true
                saveBtn.text = "Сохранить"

                if (q == null) {
                    toast("Не удалось определить ГПВ по адресу, нажмите «Сохранить» ещё раз")
                } else if (q.gpvQueues.size > 1) {
                    val items = arrayOf("Нет (авто: ${q.gpvQueues.first().name})") +
                        q.gpvQueues.map { "Предпочтительная ГПВ ${it.name}" }.toTypedArray()
                    AlertDialog.Builder(this)
                        .setTitle("У дома несколько групп ГПВ")
                        .setItems(items) { _, which ->
                            val pref = if (which == 0) null else q.gpvQueues[which - 1]
                            saveNewHouseWithQueues(
                                profileName, cityId, streetId, house.id, label,
                                intervalMin, mode12, theme, q, pref
                            )
                        }
                        .setNegativeButton("Отмена", null)
                        .show()
                } else {
                    saveNewHouseWithQueues(
                        profileName, cityId, streetId, house.id, label,
                        intervalMin, mode12, theme, q, null
                    )
                }
            }
        }.start()
    }

    private fun saveNewHouseWithQueues(
        profileName: String,
        cityId: Int,
        streetId: Int,
        houseId: Int,
        label: String,
        intervalMin: Int,
        mode12: Boolean,
        theme: ThemeMode,
        queues: AddressQueues,
        preferredGpv: Named?
    ) {
        clearBaselineGpvId(this, editing.id)
        val base = editing.copy(
            name = profileName,
            cityId = cityId,
            streetId = streetId,
            houseId = houseId,
            houseLabel = label,
            gpvId = -1,
            gpvName = "",
            preferredGpvId = preferredGpv?.id ?: -1,
            preferredGpvName = preferredGpv?.name ?: "",
            gavId = -1,
            gavName = "",
            intervalMin = intervalMin,
            mode12 = mode12,
            theme = theme
        )
        val updated = applyAddressQueues(base, queues)
        upsertProfile(this, updated, makeActive = true)
        finishSave(updated)
    }

    private fun finishSave(saved: AddressProfile) {
        saveCountdownEnabled(this, countdownSwitch.isChecked)
        saveSoundSettings(this, soundSwitch.isChecked, selectedSoundUri)
        schedule(this)
        updateAll(this)
        val appCtx = applicationContext
        markRefreshStarted()
        Thread {
            val ok = if (needsScheduleRefresh(appCtx)) {
                refreshSchedule(appCtx)
            } else {
                refreshProfileQueues(appCtx, saved.id)
                refreshEmergency(appCtx, saved.houseId)
            }
            if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
            updateAll(appCtx)
        }.start()
        finish()
    }
}
