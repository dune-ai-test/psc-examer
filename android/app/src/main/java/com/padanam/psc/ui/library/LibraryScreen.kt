package com.padanam.psc.ui.library

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.CloudQueue
import androidx.compose.material.icons.rounded.DocumentScanner
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.padanam.psc.data.model.DeckOverview
import com.padanam.psc.data.model.SetSummary
import com.padanam.psc.data.model.Topics
import com.padanam.psc.ui.AppViewModel
import com.padanam.psc.ui.components.AppTextField
import com.padanam.psc.ui.components.ChoiceChip
import com.padanam.psc.ui.components.CircleAction
import com.padanam.psc.ui.components.DarkCardButton
import com.padanam.psc.ui.components.DarkGradientCard
import com.padanam.psc.ui.components.EmptyStateCard
import com.padanam.psc.ui.components.FloatingTabBarSpace
import com.padanam.psc.ui.components.MonoChip
import com.padanam.psc.ui.components.PageHeader
import com.padanam.psc.ui.components.ProgressTrack
import com.padanam.psc.ui.components.TopSafeArea
import com.padanam.psc.ui.components.SearchField
import com.padanam.psc.ui.components.SectionHeading
import com.padanam.psc.ui.components.SetRow
import com.padanam.psc.ui.components.TopicEditor
import com.padanam.psc.ui.theme.AppType
import com.padanam.psc.ui.theme.Cloud
import com.padanam.psc.ui.theme.Indigo
import com.padanam.psc.ui.theme.IndigoSoft
import com.padanam.psc.ui.theme.IndigoText
import com.padanam.psc.ui.theme.InkMuted
import com.padanam.psc.ui.theme.Navy
import com.padanam.psc.ui.theme.OnDark
import com.padanam.psc.ui.theme.SurfaceWhite
import com.padanam.psc.util.Format
import kotlinx.coroutines.launch

private const val FILTER_ALL = "all"
private const val FILTER_SCANNED = "scanned"
private const val FILTER_SAVED = "saved"
private const val FILTER_DUE = "due"

@Composable
fun LibraryScreen(
    appVm: AppViewModel,
    canScan: Boolean,
    onScan: () -> Unit,
    onImport: () -> Unit,
    onOpenSet: (String) -> Unit,
    onOpenDecks: () -> Unit
) {
    val sets by appVm.sets.collectAsStateWithLifecycle()
    val questionCount by appVm.questionCount.collectAsStateWithLifecycle()
    val deckOverview by appVm.deckOverview.collectAsStateWithLifecycle()

    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(FILTER_ALL) }
    var subjectFilter by rememberSaveable { mutableStateOf<String?>(null) }
    var topicFilter by rememberSaveable { mutableStateOf<String?>(null) }
    var showSubjects by remember { mutableStateOf(false) }
    var createOpen by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var newTitleMl by remember { mutableStateOf("") }
    var newSubject by remember { mutableStateOf("General") }
    var newMainTopic by remember { mutableStateOf("") }
    var newSubTopic by remember { mutableStateOf("") }
    var suggestingTopic by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun isDue(summary: SetSummary): Boolean =
        summary.attemptCount == 0 || (summary.bestScore ?: 0) < Format.PASS_PERCENT

    val scannedCount = sets.count { it.set.source != "demo" }
    val savedCount = sets.count { it.attemptCount > 0 }
    val dueCount = sets.count(::isDue)
    val subjects = sets.map { it.subject }.distinct().sorted()
    val mainTopics = sets.map { it.mainTopic }.distinct().sortedBy { Topics.rank(it) }
    val subTopicSuggestions = sets.map { it.subTopic }.distinct().sortedBy { it.lowercase() }

    val filtered = sets.filter { summary ->
        val matchesQuery = query.isBlank() ||
            summary.title.contains(query, ignoreCase = true) ||
            summary.set.titleMl.contains(query, ignoreCase = true) ||
            summary.subject.contains(query, ignoreCase = true) ||
            summary.mainTopic.contains(query, ignoreCase = true) ||
            summary.subTopic.contains(query, ignoreCase = true)
        val matchesFilter = when (filter) {
            FILTER_SCANNED -> summary.set.source != "demo"
            FILTER_SAVED -> summary.attemptCount > 0
            FILTER_DUE -> isDue(summary)
            else -> true
        }
        val matchesSubject = subjectFilter == null || summary.subject == subjectFilter
        val matchesTopic = topicFilter == null || summary.mainTopic == topicFilter
        matchesQuery && matchesFilter && matchesSubject && matchesTopic
    }

    val searching = query.isNotBlank()
    val searchFocus = remember { FocusRequester() }
    val listState = rememberLazyListState()
    val week = filtered.filter {
        System.currentTimeMillis() - it.createdAt < 7L * 24 * 60 * 60 * 1000
    }
    val earlier = filtered - week.toSet()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Cloud)
    ) {
        TopSafeArea()
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 14.dp)
        ) {
            PageHeader(eyebrow = "Your question bank", title = "Library") {
                if (canScan) {
                    CircleAction(
                        icon = Icons.Rounded.Add,
                        contentDescription = "Create question set",
                        onClick = { createOpen = true },
                        size = 40.dp
                    )
                }
                CircleAction(
                    icon = Icons.Rounded.Search,
                    contentDescription = "Search library",
                    onClick = {
                        scope.launch {
                            listState.animateScrollToItem(0)
                            searchFocus.requestFocus()
                        }
                    },
                    size = 40.dp
                )
                CircleAction(
                    icon = Icons.Rounded.Tune,
                    contentDescription = "Library filters",
                    onClick = { showSubjects = !showSubjects },
                    size = 40.dp,
                    container = if (showSubjects) IndigoSoft else SurfaceWhite,
                    tint = if (showSubjects) Indigo else Navy
                )
            }
        }
        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .clipToBounds(),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 2.dp, bottom = FloatingTabBarSpace),
            verticalArrangement = Arrangement.spacedBy(20.dp)
        ) {
            item {
                SearchField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = "Search sets, topics or subjects",
                    focusRequester = searchFocus
                )
            }

            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ChoiceChip(
                        text = "All ${sets.size}",
                        selected = filter == FILTER_ALL,
                        onClick = { filter = FILTER_ALL }
                    )
                    ChoiceChip(
                        text = "Scanned $scannedCount",
                        selected = filter == FILTER_SCANNED,
                        onClick = { filter = FILTER_SCANNED }
                    )
                    ChoiceChip(
                        text = "Saved $savedCount",
                        selected = filter == FILTER_SAVED,
                        onClick = { filter = FILTER_SAVED }
                    )
                    ChoiceChip(
                        text = "Due $dueCount",
                        selected = filter == FILTER_DUE,
                        onClick = { filter = FILTER_DUE }
                    )
                }
            }

            if (!searching && deckOverview.cards > 0) {
                item {
                    DeckLibraryEntry(
                        overview = deckOverview,
                        onClick = onOpenDecks
                    )
                }
            }

            if (showSubjects && (mainTopics.isNotEmpty() || subjects.isNotEmpty())) {
                if (mainTopics.isNotEmpty()) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                "FILTER BY MAIN TOPIC",
                                style = AppType.MonoSmall.copy(letterSpacing = 0.8.sp),
                                color = InkMuted
                            )
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                ChoiceChip(
                                    text = "Any topic",
                                    selected = topicFilter == null,
                                    onClick = { topicFilter = null }
                                )
                                mainTopics.forEach { topic ->
                                    ChoiceChip(
                                        text = topic,
                                        selected = topicFilter == topic,
                                        onClick = {
                                            topicFilter = if (topicFilter == topic) null else topic
                                        }
                                    )
                                }
                            }
                        }
                    }
                }
                if (subjects.isNotEmpty()) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                "FILTER BY SUBJECT",
                                style = AppType.MonoSmall.copy(letterSpacing = 0.8.sp),
                                color = InkMuted
                            )
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                ChoiceChip(
                                    text = "Any subject",
                                    selected = subjectFilter == null,
                                    onClick = { subjectFilter = null }
                                )
                                subjects.forEach { subject ->
                                    ChoiceChip(
                                        text = subject,
                                        selected = subjectFilter == subject,
                                        onClick = {
                                            subjectFilter = if (subjectFilter == subject) null else subject
                                        }
                                    )
                                }
                            }
                        }
                    }
                }
            }

            if (!searching && canScan) {
                item {
                    ScanCard(
                        setCount = sets.size,
                        onScan = onScan,
                        onImport = onImport
                    )
                }
            }

            if (sets.isEmpty()) {
                item {
                    if (canScan) {
                        EmptyStateCard(
                            icon = Icons.Rounded.DocumentScanner,
                            title = "No question sets yet",
                            body = "Scan a photo of a question sheet and every question with its options is saved here automatically.",
                            primaryLabel = "Scan your first question",
                            onPrimary = onScan,
                            primaryIcon = Icons.Rounded.DocumentScanner,
                            secondaryLabel = "Import from photos",
                            onSecondary = onImport,
                            secondaryIcon = Icons.Rounded.Image
                        )
                    } else {
                        EmptyStateCard(
                            icon = Icons.Rounded.CloudQueue,
                            title = "Waiting for your library",
                            body = "Your administrator assigns question sets to this account. Open Settings and press Sync now to check for new sets."
                        )
                    }
                }
                item {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(IndigoSoft)
                            .padding(horizontal = 14.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            Icons.Rounded.Lightbulb,
                            null,
                            tint = Indigo,
                            modifier = Modifier.size(17.dp)
                        )
                        Text(
                            if (canScan) {
                                "One photo can hold up to 5 questions — we split them for you."
                            } else {
                                "Assigned sets arrive after you sign in and sync your account."
                            },
                            style = AppType.BodySmall,
                            color = IndigoText
                        )
                    }
                }
            } else if (filtered.isEmpty()) {
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(20.dp))
                            .background(SurfaceWhite)
                            .padding(22.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text("No sets match", style = AppType.SectionTitle, color = Navy)
                        Text(
                            "Try a different search, main topic or subject filter.",
                            style = AppType.BodySmall,
                            color = InkMuted
                        )
                        Text(
                            "Clear filters",
                            style = AppType.LabelSmallStrong,
                            color = Indigo,
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(IndigoSoft)
                                .clickable {
                                    query = ""
                                    filter = FILTER_ALL
                                    subjectFilter = null
                                    topicFilter = null
                                }
                                .padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
            } else {
                if (week.isNotEmpty()) {
                    item { SectionHeading(title = "This week", meta = "${week.size} sets") }
                    items(week, key = { it.id }) { summary ->
                        SetRow(
                            summary = summary,
                            isNew = summary.attemptCount == 0 &&
                                System.currentTimeMillis() - summary.createdAt < 6L * 60 * 60 * 1000,
                            onClick = { onOpenSet(summary.id) }
                        )
                    }
                }
                if (earlier.isNotEmpty()) {
                    item { SectionHeading(title = "Earlier", meta = "${earlier.size} sets") }
                    items(earlier, key = { it.id }) { summary ->
                        SetRow(
                            summary = summary,
                            isNew = false,
                            onClick = { onOpenSet(summary.id) }
                        )
                    }
                }
            }

            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        "${sets.size} sets · ${Format.number(questionCount)} questions",
                        style = AppType.MonoSmall,
                        color = InkMuted
                    )
                    Text(
                        if (canScan) "ADMIN LIBRARY" else "ASSIGNED LIBRARY",
                        style = AppType.MonoSmall.copy(letterSpacing = 0.5.sp),
                        color = InkMuted
                    )
                }
            }
        }
    }

    if (createOpen) {
        val effectiveMainTopic = newMainTopic.ifBlank { Topics.infer(newTitle, newSubject) }
        Dialog(
            onDismissRequest = { createOpen = false },
            properties = DialogProperties(
                usePlatformDefaultWidth = false,
                decorFitsSystemWindows = false
            )
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) { detectTapGestures { createOpen = false } }
                    .safeDrawingPadding()
                    .padding(horizontal = 20.dp, vertical = 24.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    modifier = Modifier
                        .widthIn(max = 560.dp)
                        .fillMaxWidth()
                        .heightIn(max = 560.dp)
                        .pointerInput(Unit) { detectTapGestures { } }
                        .clip(RoundedCornerShape(24.dp))
                        .background(SurfaceWhite)
                ) {
                    Text(
                        "New question set",
                        style = AppType.Question,
                        color = Navy,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp)
                    )
                    Column(
                        modifier = Modifier
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp, vertical = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        AppTextField(
                            label = "Set name",
                            value = newTitle,
                            onValueChange = { newTitle = it },
                            placeholder = "e.g. Kerala history"
                        )
                        AppTextField(
                            label = "Malayalam name",
                            value = newTitleMl,
                            onValueChange = { newTitleMl = it },
                            placeholder = "Optional"
                        )
                        AppTextField(
                            label = "Subject",
                            value = newSubject,
                            onValueChange = { newSubject = it },
                            placeholder = "General"
                        )
                        TopicEditor(
                            mainTopic = effectiveMainTopic,
                            onMainTopicChange = { newMainTopic = it },
                            subTopic = newSubTopic,
                            onSubTopicChange = { newSubTopic = it },
                            suggestions = subTopicSuggestions,
                            onSuggest = {
                                if (newTitle.isNotBlank() && !suggestingTopic) {
                                    suggestingTopic = true
                                    scope.launch {
                                        val suggestion = appVm.suggestTopics(
                                            title = newTitle,
                                            subject = newSubject,
                                            subTopic = newSubTopic,
                                            samples = emptyList()
                                        )
                                        newMainTopic = suggestion.mainTopic
                                        newSubTopic = suggestion.subTopic
                                        suggestingTopic = false
                                    }
                                }
                            },
                            suggesting = suggestingTopic,
                            suggestEnabled = newTitle.isNotBlank(),
                            hint = "The main topic is fixed. A blank subtopic defaults to the set name."
                        )
                    }
                    Text(
                        "The set starts empty. Add questions from its detail screen.",
                        style = AppType.BodyTiny,
                        color = InkMuted,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 8.dp)
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 20.dp, end = 12.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TextButton(onClick = { createOpen = false }) {
                            Text("Cancel", color = Navy)
                        }
                        TextButton(
                            onClick = {
                                appVm.createSet(
                                    newTitle,
                                    newTitleMl,
                                    newSubject,
                                    effectiveMainTopic,
                                    newSubTopic
                                )
                                createOpen = false
                                newTitle = ""
                                newTitleMl = ""
                                newSubject = "General"
                                newMainTopic = ""
                                newSubTopic = ""
                            },
                            enabled = newTitle.isNotBlank()
                        ) {
                            Text(
                                "Create",
                                color = if (newTitle.isNotBlank()) Indigo else InkMuted
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DeckLibraryEntry(overview: DeckOverview, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(SurfaceWhite)
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            modifier = Modifier
                .size(42.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(IndigoSoft),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Rounded.Layers, null, tint = Indigo, modifier = Modifier.size(20.dp))
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Swipe decks", style = AppType.LabelSmallStrong, color = Navy)
                MonoChip(text = "${overview.cards} cards")
            }
            Text(
                "${overview.topicCount} topics · ${overview.pct}% learned",
                style = AppType.BodyTiny,
                color = InkMuted
            )
            ProgressTrack(
                progress = overview.pct / 100f,
                height = 4.dp
            )
        }
        Icon(Icons.Rounded.ChevronRight, null, tint = InkMuted, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun ScanCard(
    setCount: Int,
    onScan: () -> Unit,
    onImport: () -> Unit
) {
    DarkGradientCard(corner = 26.dp) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(OnDark.copy(alpha = 0.1f))
                    .padding(horizontal = 9.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Icon(
                    Icons.Rounded.DocumentScanner,
                    null,
                    tint = OnDark,
                    modifier = Modifier.size(13.dp)
                )
                Text("AI capture", style = AppType.MonoChip, color = OnDark)
            }
            Text(
                when {
                    setCount == 0 -> "READY"
                    else -> "$setCount SETS"
                },
                style = AppType.MonoSmall.copy(letterSpacing = 0.5.sp),
                color = OnDark.copy(alpha = 0.5f)
            )
        }
        Text(
            "Photograph a question.\nGet every option.",
            style = AppType.HeroTitle,
            color = OnDark
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            DarkCardButton(
                text = "Scan question",
                icon = Icons.Rounded.CameraAlt,
                onClick = onScan,
                modifier = Modifier.weight(1f),
                filled = true
            )
            DarkCardButton(
                text = "Upload",
                icon = Icons.Rounded.Image,
                onClick = onImport
            )
        }
    }
}
