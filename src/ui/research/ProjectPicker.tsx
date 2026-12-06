// Choosing a project, and starting one.
//
// A project is the unit everything else hangs off: the research state keys on
// it, the CLI session is per project, the workspace on disk is per project, and
// so is every list the window draws. There is nothing to run until there is
// one.
//
// It sits in the window's header rather than in the rail. The rail had both
// this and the nine flows in one column, and the project half had no ceiling --
// a question of two lines and a dozen watch keywords pushed All papers off the
// bottom of a 232px column. More than the space, it was two different kinds of
// thing stacked in one list: *which project* is the context everything else is
// read in, and reading it as the tenth item above "Daily digest" is reading it
// as a sibling of the flows. In the header it is what it is -- the answer to
// "where am I", above everything that answer governs.
//
// So the bar is one line: the project, its question, and a disclosure holding
// what is true of the project but not needed at a glance -- the watch keywords,
// and the two actions.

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

/**
 * The form that makes a project. Unchanged in substance from when it lived in
 * the rail: it is the whole picker while there is nothing to pick.
 */
function NewProjectForm({
  canCancel,
  busy,
  isZh,
  onCreate,
  onCancel,
}: {
  canCancel: boolean;
  busy: boolean;
  isZh: boolean;
  onCreate: (name: string, question: string) => void;
  onCancel: () => void;
}) {
  const strings = researchStrings(isZh);
  const [name, setName] = React.useState("");
  const [question, setQuestion] = React.useState("");
  const ready = name.trim().length > 0 && question.trim().length > 0;

  const submit = () => {
    if (!ready || busy) {
      return;
    }
    onCreate(name.trim(), question.trim());
    setName("");
    setQuestion("");
  };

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
        {canCancel ? (
          <button className="pr-button" onClick={onCancel} type="button">
            {strings.cancel}
          </button>
        ) : null}
      </div>
    </section>
  );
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
  const [open, setOpen] = React.useState(false);

  // The form is the whole picker until there is something to pick.
  React.useEffect(() => {
    if (projects.length) {
      return;
    }
    setCreating(true);
  }, [projects.length]);

  // A project switch changes what every pane below is about, so the disclosure
  // closes with it rather than leaving the previous project's keywords open
  // under the new project's name.
  React.useEffect(() => {
    setOpen(false);
  }, [projectId]);

  if (creating) {
    return (
      <NewProjectForm
        busy={busy}
        canCancel={projects.length > 0}
        isZh={isZh}
        onCancel={() => setCreating(false)}
        onCreate={(name, question) => {
          onCreate(name, question);
          setCreating(false);
        }}
      />
    );
  }

  const current = projects.find((project) => project.id === projectId) || null;
  const keywords = watch?.keywords ?? [];
  const categories = watch?.arxivCategories ?? [];

  return (
    <div className="pr-project">
      <div className="pr-project-bar">
        <label className="pr-project-label" htmlFor="pr-project">
          {strings.project}
        </label>
        <select
          className="pr-input pr-project-select"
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
        {/* One line, with the whole question in the tooltip. The question is
            what the project *is*, so it belongs on screen; at full height it
            was eating a third of the window's chrome. */}
        {current ? (
          <p className="pr-project-question" title={current.question}>
            {current.question}
          </p>
        ) : null}
        <button
          aria-expanded={open}
          className={open ? "pr-button pr-button--small pr-button--on" : "pr-button pr-button--small"}
          onClick={() => setOpen((was) => !was)}
          type="button"
        >
          {strings.projectDetails}
        </button>
      </div>

      {open ? (
        <div className="pr-project-more">
          {keywords.length || categories.length ? (
            <ul className="pr-chips">
              {keywords.map((keyword) => (
                <li className="pr-chip" key={keyword}>
                  {keyword}
                </li>
              ))}
              {categories.map((category) => (
                <li className="pr-chip pr-chip--quiet" key={category}>
                  {category}
                </li>
              ))}
            </ul>
          ) : null}
          <button className="pr-button" onClick={() => setCreating(true)} type="button">
            {strings.newProject}
          </button>
        </div>
      ) : null}
    </div>
  );
}
