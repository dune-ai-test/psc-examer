package com.padanam.psc.ui.scan

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.padanam.psc.AppContainer
import com.padanam.psc.data.auth.AuthSession
import com.padanam.psc.data.model.AiDeckScanResult
import com.padanam.psc.data.model.AiScanResult
import com.padanam.psc.data.model.ScanDeckDestination
import com.padanam.psc.data.model.ScanDestination
import com.padanam.psc.data.model.ScanMode
import com.padanam.psc.data.model.TopicSuggestion
import com.padanam.psc.data.model.Topics
import com.padanam.psc.data.prefs.AppSettings
import com.padanam.psc.data.remote.ScanException
import com.padanam.psc.data.remote.ScanImage
import com.padanam.psc.data.repo.LibraryRepository
import com.padanam.psc.util.ImageUtils
import com.padanam.psc.util.PreparedImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class AnalysingState(
    val images: List<PreparedImage> = emptyList(),
    val mode: String = ScanMode.SET,
    val stage: String = "UPLOADING",
    val progress: Int = 0,
    val error: String? = null,
    val running: Boolean = false,
    val setId: String? = null,
    val questionCount: Int = 0,
    val draft: AiScanResult? = null,
    val deckDraft: AiDeckScanResult? = null,
    val destinations: List<ScanDestination> = emptyList(),
    val targetSetId: String? = null,
    val deckDestinations: List<ScanDeckDestination> = emptyList(),
    val targetDeckKey: String? = null,
    val suggestingTopics: Boolean = false,
    val topicNotice: String? = null,
    val savedTitle: String = "",
    val appended: Boolean = false,
    val savingDeck: Boolean = false,
    val deckSaved: Boolean = false,
    val deckError: String? = null
) {
    val isDeck: Boolean get() = mode == ScanMode.DECK

    val stageLabel: String
        get() = when (stage) {
            "UPLOADING" -> "UPLOADING IMAGE"
            "READING" -> "READING TEXT"
            "MATCHING" -> if (isDeck) "CHECKING ANSWERS" else "MATCHING OPTIONS"
            "REVIEW" -> "READY TO SAVE"
            "SAVING" -> "SAVING TO DATABASE"
            "DONE" -> "READY"
            "ERROR" -> "SCAN PAUSED"
            else -> stage
        }

    val note: String
        get() = when (stage) {
            "UPLOADING" -> "Preparing a compact copy of your photograph"
            "READING" -> if (isDeck) {
                "The scanner is reading each question and its answer"
            } else {
                "The scanner is reading the question and every option"
            }
            "MATCHING" -> if (isDeck) {
                "Aligning English and Malayalam, then checking each answer"
            } else {
                "Aligning English and Malayalam, then checking the answer"
            }
            "REVIEW" -> if (isDeck) {
                "Check the cards, then choose where they should go"
            } else {
                "Check the draft, then choose where the questions should go"
            }
            "SAVING" -> "Writing the reviewed questions into your library"
            "DONE" -> "Saved. Opening the scan result…"
            "ERROR" -> error ?: "Something interrupted the scan."
            else -> "Usually ready in a few seconds — keep this screen open"
        }

    val targetTitle: String?
        get() = destinations.firstOrNull { it.id == targetSetId }?.title

    val targetDeck: ScanDeckDestination?
        get() = deckDestinations.firstOrNull { it.key == targetDeckKey }
}

class AnalysingViewModel(private val container: AppContainer) : ViewModel() {

    private val _state = MutableStateFlow(
        AnalysingState(
            images = container.scanSession.images.value,
            mode = container.scanSession.mode.value
        )
    )
    val state = _state.asStateFlow()

    private var started = false
    private var progressJob: Job? = null
    private var workJob: Job? = null
    private var saveJob: Job? = null

    fun start() {
        if (started) return
        started = true

        val images = container.scanSession.images.value
        val mode = container.scanSession.mode.value
        if (images.isEmpty()) {
            _state.update {
                it.copy(
                    images = images,
                    error = "No photo was received. Go back and scan again.",
                    stage = "ERROR",
                    running = false
                )
            }
            return
        }

        _state.update {
            it.copy(
                images = images,
                mode = mode,
                stage = "UPLOADING",
                progress = 2,
                error = null,
                running = true
            )
        }

        progressJob = viewModelScope.launch {
            while (isActive) {
                delay(220)
                val snapshot = _state.value
                if (snapshot.stage == "ERROR" ||
                    snapshot.stage == "REVIEW" ||
                    snapshot.stage == "DONE"
                ) {
                    continue
                }
                val cap = when (snapshot.stage) {
                    "UPLOADING" -> 36
                    "READING" -> 66
                    "MATCHING" -> 92
                    "SAVING" -> 98
                    else -> 98
                }
                if (snapshot.progress < cap) {
                    _state.update { it.copy(progress = (it.progress + 1).coerceAtMost(cap)) }
                }
            }
        }

        workJob = viewModelScope.launch {
            try {
                val settings = withContext(Dispatchers.IO) { container.settingsRepository.current() }
                if (settings.serverUrl.isBlank()) {
                    throw ScanException("Add the Padanam site address in Settings, then scan again.")
                }
                val session = withContext(Dispatchers.IO) { container.authRepository.current() }
                    ?: throw ScanException("Sign in again to scan pages.")
                if (!session.user.isAdmin) {
                    throw ScanException("Only the administrator can scan pages.")
                }

                val payload = withContext(Dispatchers.IO) {
                    images.map { prepared ->
                        ScanImage(
                            bytes = ImageUtils.compressForUpload(prepared.path),
                            mimeType = "image/jpeg"
                        )
                    }
                }

                _state.update {
                    it.copy(stage = "READING", progress = it.progress.coerceAtLeast(38))
                }

                if (mode == ScanMode.DECK) {
                    val result = container.scanRepository.extractCards(
                        baseUrl = settings.serverUrl,
                        token = session.token,
                        images = payload
                    )

                    _state.update {
                        it.copy(stage = "MATCHING", progress = it.progress.coerceAtLeast(68))
                    }

                    if (result.cards.isEmpty()) {
                        throw ScanException(
                            "No question-and-answer cards were found in these pages. Use a sharper photo and try again."
                        )
                    }

                    /* Refresh the shared deck cache so the review can offer
                       existing scanned subtopics as append targets. */
                    val deckDestinations = withContext(Dispatchers.IO) {
                        val base = session.serverUrl.ifBlank { settings.serverUrl }
                        runCatching {
                            val remote = container.serverApi.deckCards(base, session.token)
                            container.deckCardStore.save(remote)
                        }
                        runCatching { container.deckRepository.scanDestinations() }
                            .getOrDefault(emptyList())
                    }

                    _state.update {
                        it.copy(
                            stage = "REVIEW",
                            progress = 100,
                            running = false,
                            error = null,
                            questionCount = result.cards.size,
                            deckDraft = result,
                            draft = null,
                            destinations = emptyList(),
                            targetSetId = null,
                            deckDestinations = deckDestinations,
                            targetDeckKey = null
                        )
                    }
                } else {
                    val result = container.scanRepository.extractQuestions(
                        baseUrl = settings.serverUrl,
                        token = session.token,
                        images = payload
                    )

                    _state.update {
                        it.copy(stage = "MATCHING", progress = it.progress.coerceAtLeast(68))
                    }

                    if (result.questions.isEmpty()) {
                        throw ScanException(
                            "No questions were found in these pages. Use a sharper photo and try again."
                        )
                    }

                    val destinations = withContext(Dispatchers.IO) {
                        container.libraryRepository.scanDestinations()
                    }

                    _state.update {
                        it.copy(
                            stage = "REVIEW",
                            progress = 100,
                            running = false,
                            error = null,
                            questionCount = result.questions.size,
                            draft = result,
                            deckDraft = null,
                            destinations = destinations,
                            targetSetId = null,
                            deckDestinations = emptyList(),
                            targetDeckKey = null
                        )
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: ScanException) {
                progressJob?.cancel()
                _state.update {
                    it.copy(
                        stage = "ERROR",
                        running = false,
                        error = error.message ?: "The scan failed. Try again."
                    )
                }
            } catch (error: Exception) {
                progressJob?.cancel()
                _state.update {
                    it.copy(
                        stage = "ERROR",
                        running = false,
                        error = error.message
                            ?: "The scan was interrupted. Check your connection and try again."
                    )
                }
            }
        }
    }

    /** Chooses the destination for the draft. `null` creates a new set. */
    fun selectTarget(setId: String?) {
        if (setId != null && _state.value.destinations.none { it.id == setId }) return
        _state.update { it.copy(targetSetId = setId, error = null) }
    }

    /** Chooses an existing deck subtopic for the scan, or null for a new deck. */
    fun selectDeckTarget(key: String?) {
        if (key != null && _state.value.deckDestinations.none { it.key == key }) return
        _state.update { it.copy(targetDeckKey = key, deckError = null, topicNotice = null) }
    }

    /** Edits the topics that will be copied when a new set or deck is saved. */
    fun updateDraftTopic(mainTopic: String? = null, subTopic: String? = null) {
        _state.update { state ->
            if (state.isDeck) {
                val deck = state.deckDraft ?: return@update state
                state.copy(
                    deckDraft = deck.copy(
                        mainTopic = mainTopic ?: deck.mainTopic,
                        subTopic = subTopic ?: deck.subTopic
                    ),
                    topicNotice = null
                )
            } else {
                val draft = state.draft ?: return@update state
                state.copy(
                    draft = draft.copy(
                        mainTopic = mainTopic ?: draft.mainTopic,
                        subTopic = subTopic ?: draft.subTopic
                    ),
                    topicNotice = null
                )
            }
        }
    }

    /**
     * Classifies the draft with the server-side provider. The fallback keeps the
     * form useful when AI is not configured, exactly like the web app.
     */
    fun suggestTopics() {
        val snapshot = _state.value
        val deckDraft = snapshot.deckDraft
        val draft = snapshot.draft
        if (draft == null && deckDraft == null) return
        if (snapshot.suggestingTopics) return
        _state.update { it.copy(suggestingTopics = true, topicNotice = null) }

        val title = deckDraft?.title ?: draft?.title.orEmpty()
        val subject = deckDraft?.subject ?: draft?.subject.orEmpty()
        val currentSubTopic = deckDraft?.subTopic ?: draft?.subTopic.orEmpty()
        val currentMainTopic = deckDraft?.mainTopic ?: draft?.mainTopic.orEmpty()
        val samples = if (deckDraft != null) {
            deckDraft.cards.take(8).map { it.questionEn.ifBlank { it.questionMl } }
        } else {
            draft?.questions.orEmpty().take(8).map { it.questionEn.ifBlank { it.questionMl } }
        }

        viewModelScope.launch {
            val settings = withContext(Dispatchers.IO) { container.settingsRepository.current() }
            val session = withContext(Dispatchers.IO) { container.authRepository.current() }
            val existing = withContext(Dispatchers.IO) {
                runCatching { container.libraryRepository.subTopics() }.getOrDefault(emptyList())
            }

            var suggestion: TopicSuggestion? = null
            var notice: String? = null
            if (settings.serverUrl.isBlank() || session == null) {
                notice = "AI is unavailable. Filled a local topic guess."
            } else {
                suggestion = runCatching {
                    container.serverApi.classifyTopic(
                        baseUrl = settings.serverUrl,
                        token = session.token,
                        title = title,
                        subject = subject,
                        subTopic = currentSubTopic,
                        subTopics = existing,
                        samples = samples
                    )
                }.getOrElse { error ->
                    notice = (error.message?.takeIf { it.isNotBlank() }
                        ?: "The AI could not classify this set.") +
                        " Filled a local topic guess."
                    null
                }
                if (suggestion != null) {
                    val resolved = suggestion
                    notice = "AI suggested ${resolved.mainTopic} · ${resolved.subTopic}"
                }
            }

            val mainTopic = suggestion?.mainTopic
                ?: Topics.normalize(currentMainTopic, title, subject)
            val subTopic = suggestion?.subTopic
                ?: Topics.subTopic(currentSubTopic, title)

            _state.update { state ->
                if (state.isDeck) {
                    val current = state.deckDraft ?: return@update state
                    state.copy(
                        deckDraft = current.copy(mainTopic = mainTopic, subTopic = subTopic),
                        suggestingTopics = false,
                        topicNotice = notice
                    )
                } else {
                    val current = state.draft ?: return@update state
                    state.copy(
                        draft = current.copy(mainTopic = mainTopic, subTopic = subTopic),
                        suggestingTopics = false,
                        topicNotice = notice
                    )
                }
            }
        }
    }

    /** Persists the reviewed draft as a new set or appends it to the target. */
    fun saveDraft() {
        val snapshot = _state.value
        if (snapshot.isDeck) return
        val draft = snapshot.draft ?: return
        if (snapshot.running) return

        val images = snapshot.images
        val targetSetId = snapshot.targetSetId
        _state.update {
            it.copy(stage = "SAVING", progress = 94, running = true, error = null)
        }

        saveJob = viewModelScope.launch {
            try {
                val settings = withContext(Dispatchers.IO) { container.settingsRepository.current() }
                val session = withContext(Dispatchers.IO) { container.authRepository.current() }
                    ?: throw ScanException("Sign in again to save questions.")
                if (!session.user.isAdmin) {
                    throw ScanException("Only the administrator can save scanned questions.")
                }

                val source = if (images.any { it.source == LibraryRepository.SOURCE_IMPORT }) {
                    LibraryRepository.SOURCE_IMPORT
                } else {
                    LibraryRepository.SOURCE_SCAN
                }

                val saved = withContext(Dispatchers.IO) {
                    if (targetSetId == null) {
                        val setId = container.libraryRepository.saveScan(
                            result = draft,
                            source = source,
                            imagePaths = images.map { it.path }
                        )
                        SavedScan(
                            setId = setId,
                            title = container.libraryRepository.titleOf(setId)
                                .ifBlank { draft.title.ifBlank { "Scanned set" } },
                            added = draft.questions.size,
                            appended = false
                        )
                    } else {
                        val appended = container.libraryRepository.appendScan(targetSetId, draft)
                        if (appended.added == 0) {
                            throw ScanException(
                                "That set is no longer in your library. Pick another destination and try again."
                            )
                        }
                        SavedScan(
                            setId = targetSetId,
                            title = appended.title,
                            added = appended.added,
                            appended = true
                        )
                    }
                }

                // The set is already committed. A preferences hiccup must not
                // bounce the review screen back and invite a duplicate save.
                withContext(Dispatchers.IO) {
                    runCatching { container.settingsRepository.markSavedToLibrary(saved.setId) }
                }

                _state.update {
                    it.copy(
                        stage = "DONE",
                        progress = 100,
                        running = false,
                        error = null,
                        setId = saved.setId,
                        questionCount = saved.added,
                        savedTitle = saved.title,
                        appended = saved.appended
                    )
                }
                container.scanSession.clear()

                if (settings.autoSync) syncInBackground(settings, session)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        stage = "REVIEW",
                        progress = 100,
                        running = false,
                        error = error.message ?: "Couldn't save the scan. Try again."
                    )
                }
            }
        }
    }

    /**
     * Copies the reviewed draft into the shared scanned-deck database without
     * touching the library. Set scans can still be saved to the library as
     * well; deck scans only go here.
     */
    fun saveDraftToDeck() {
        val snapshot = _state.value
        val draft = snapshot.draft
        val deckDraft = snapshot.deckDraft
        val targetDeck = snapshot.targetDeck
        if (draft == null && deckDraft == null) return
        if (snapshot.running || snapshot.savingDeck || snapshot.deckSaved) return

        _state.update {
            it.copy(savingDeck = true, deckError = null)
        }

        viewModelScope.launch {
            try {
                val settings = withContext(Dispatchers.IO) {
                    container.settingsRepository.current()
                }
                val session = withContext(Dispatchers.IO) {
                    container.authRepository.current()
                } ?: throw ScanException("Sign in again to save scanned decks.")
                if (!session.user.isAdmin) {
                    throw ScanException("Only the administrator can save scanned decks.")
                }
                val base = session.serverUrl.ifBlank { settings.serverUrl }
                if (base.isBlank()) {
                    throw ScanException("Add the address of your Padanam site in Settings first.")
                }

                withContext(Dispatchers.IO) {
                    when {
                        deckDraft != null -> container.serverApi.saveDeckCards(
                            base,
                            session.token,
                            deckDraft,
                            targetDeck
                        )
                        draft != null -> container.serverApi.saveDeckCards(
                            base,
                            session.token,
                            draft
                        )
                    }
                }

                /* Refresh the local cache so the new cards are visible even if
                   the deck library was opened moments ago. */
                withContext(Dispatchers.IO) {
                    runCatching {
                        val cards = container.serverApi.deckCards(base, session.token)
                        container.deckCardStore.save(cards)
                    }
                }

                _state.update {
                    it.copy(savingDeck = false, deckSaved = true, deckError = null)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        savingDeck = false,
                        deckError = error.message ?: "Couldn't save these cards to decks."
                    )
                }
            }
        }
    }

    private fun syncInBackground(settings: AppSettings, session: AuthSession) {
        viewModelScope.launch(Dispatchers.IO) {
            runCatching {
                val outcome = container.cloudSyncRepository.sync(
                    settings.serverUrl,
                    session,
                    settings
                )
                if (outcome.ok) {
                    container.settingsRepository.markSynced(outcome.message)
                } else {
                    container.settingsRepository.markSyncFailed(outcome.message)
                }
            }
        }
    }

    fun retry() {
        workJob?.cancel()
        progressJob?.cancel()
        saveJob?.cancel()
        started = false
        _state.value = _state.value.copy(
            stage = "UPLOADING",
            progress = 2,
            error = null,
            running = false,
            setId = null,
            questionCount = 0,
            draft = null,
            deckDraft = null,
            destinations = emptyList(),
            targetSetId = null,
            suggestingTopics = false,
            topicNotice = null,
            savedTitle = "",
            appended = false,
            savingDeck = false,
            deckSaved = false,
            deckError = null
        )
        start()
    }

    fun cancel() {
        workJob?.cancel()
        progressJob?.cancel()
        saveJob?.cancel()
        container.scanSession.clear()
        _state.update { it.copy(running = false, stage = "ERROR", error = "Scan cancelled.") }
    }

    override fun onCleared() {
        super.onCleared()
        workJob?.cancel()
        progressJob?.cancel()
        saveJob?.cancel()
    }

    companion object {
        fun factory(container: AppContainer): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T {
                    return AnalysingViewModel(container) as T
                }
            }
    }
}

private data class SavedScan(
    val setId: String,
    val title: String,
    val added: Int,
    val appended: Boolean
)
