<?php
declare(strict_types=1);

return [
    'enabled' => true,
    'storyFile' => __DIR__ . '/../story/demo.json',
    // null uses the first text question before the first scene. An explicit
    // variable ID can be set here if the story asks other questions first.
    'nameVariable' => null,
    'showLeaderboardOnStart' => false,
];
