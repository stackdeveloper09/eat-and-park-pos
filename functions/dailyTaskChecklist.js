function buildDailyTaskItems(templates, dutyRole) {
  if (!dutyRole) return [];

  return templates
    .filter((task) => task.dutyRole === dutyRole && task.active !== false)
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
    .map((task) => ({
      taskId: task.id,
      title: String(task.title || ""),
      section: ["opening", "service", "closing"].includes(task.section) ? task.section : "service",
      done: false,
      doneAt: null,
      note: "",
      photoUrl: "",
      requirePhoto: task.requirePhoto === true,
      requireNote: task.requireNote === true,
    }))
    .filter((task) => task.title);
}

function mergeDailyTaskItems(existingTasks, templateTasks) {
  const currentTasks = Array.isArray(existingTasks) ? existingTasks : [];
  const existingIds = new Set(currentTasks.map((task) => task.taskId));
  const missingTasks = templateTasks.filter((task) => !existingIds.has(task.taskId));
  return [...currentTasks, ...missingTasks];
}

function dailyTaskDocumentId(staffId, date) {
  return `${staffId}_${date}`;
}

module.exports = {
  buildDailyTaskItems,
  mergeDailyTaskItems,
  dailyTaskDocumentId,
};
