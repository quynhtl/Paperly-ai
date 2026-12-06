// Choosing a project, and starting one.
//
// A project is the unit everything else hangs off: the research state keys on
// it, the CLI session is per project, and so is the workspace on disk. There is
// nothing to run until there is one, which is why this sits at the top of the
// window rather than behind a setting.

// Every text field here listens for `onInput`, not `onChange`.
//
// Measured in the studio window, which is a XUL window showing an XHTML
// document: React's `onChange` fires for the `<input>` and never for the
// `<textarea>`. Typing "hello" into the question gave five `onInput` events
// carrying "h", "he", "hel", "hell", "hello" and not one `onChange`, so the
// state stayed empty while the text sat in the DOM, and Create stayed disabled
// in front of a form that looked filled in. `onInput` is React's passthrough
// for the native event and fires for both. A `<select>` keeps `onChange`: it
// has no input event.
import React from "react";
import type { ProjectRecord, WatchProfile } from "../../modules/research/types";
import { researchStrings } from "./researchStrings";

export interface ProjectPickerProps {
  projects: ProjectRecord[];
  projectId: string | null;
  watch: WatchProfile | null;
  isZh: boolean;
  busy: boolean;
  onSelect: (projectId: string) => void;
  onCreate: (name: string, question: string) => void;
}

export function ProjectPicker({
  projects,
  projectId,
  watch,
  isZh,
  busy,
  onSelect,
  onCreate,
}: ProjectPickerProps) {
  const strings = researchStrings(isZh);
  const [creating, setCreating] = React.useState(!projects.length);
  const [name, setName] = React.useState("");
  const [question, setQuestion] = React.useState("");

  // The form is the whole picker until there is something to pick.
  React.useEffect(() => {
    if (projects.length) {
      return;
    }
    setCreating(true);
  }, [projects.length]);

  const current = projects.find((project) => project.id === projectId) || null;
  const ready = name.trim().length > 0 && question.trim().length > 0;

  const submit = () => {
    if (!ready || busy) {
      return;
    }
    onCreate(name.trim(), question.trim());
    setName("");
    setQuestion("");
    setCreating(false);
  };

  if (creating) {
    return (
      <section className="pr-picker pr-picker--new">
        <div className="pr-field">
          <label className="pr-side-label" htmlFor="pr-new-name">
            {strings.projectName}
          </label>
          <input
            autoFocus
            className="pr-input"
            id="pr-new-name"
            onInput={(event) => setName((event.target as HTMLInputElement).value)}
            value={name}
          />
        </div>
        <div className="pr-field">
          <label className="pr-side-label" htmlFor="pr-new-question">
            {strings.question}
          </label>
          <textarea
            className="pr-input pr-input--area"
            id="pr-new-question"
            onInput={(event) => setQuestion((event.target as HTMLTextAreaElement).value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                submit();
              }
            }}
            rows={3}
            value={question}
          />
        </div>
        <div className="pr-picker-actions">
          <button
            className="pr-button pr-button--primary"
            disabled={!ready || busy}
            onClick={submit}
            type="button"
          >
            {strings.create}
          </button>
          {projects.length ? (
            <button className="pr-button" onClick={() => setCreating(false)} type="button">
              {strings.cancel}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="pr-picker">
      <div className="pr-field">
        <label className="pr-side-label" htmlFor="pr-project">
          {strings.project}
        </label>
        <select
          className="pr-input"
          id="pr-project"
          onChange={(event) => onSelect(event.target.value)}
          value={projectId || ""}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </div>
      {current ? <p className="pr-picker-question">{current.question}</p> : null}
      {watch?.keywords.length ? (
        <ul className="pr-chips">
          {watch.keywords.slice(0, 8).map((keyword) => (
            <li className="pr-chip" key={keyword}>
              {keyword}
            </li>
          ))}
          {watch.arxivCategories.slice(0, 4).map((category) => (
            <li className="pr-chip pr-chip--quiet" key={category}>
              {category}
            </li>
          ))}
        </ul>
      ) : null}
      <button className="pr-button" onClick={() => setCreating(true)} type="button">
        {strings.newProject}
      </button>
    </section>
  );
}
