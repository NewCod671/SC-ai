import React, { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { CircleHelp, LoaderCircle, Trash2, X } from "lucide-react";

export function ModalFrame({ children, className = "", labelledBy, describedBy, onClose, busy = false }) {
  const dialogRef = useRef(null);
  const startedOnBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector("[data-dialog-focus]:enabled")?.focus({preventScroll:true});
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  }, []);

  const isBackdrop = event => {
    if(event.target!==event.currentTarget)return false;
    const rect=event.currentTarget.getBoundingClientRect();
    return event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom;
  };

  return <dialog ref={dialogRef} className={`modal app-dialog ${className}`} aria-labelledby={labelledBy} aria-describedby={describedBy} aria-modal="true" aria-busy={busy||undefined}
    onCancel={event=>{event.preventDefault();if(!busy)onClose();}}
    onPointerDown={event=>{startedOnBackdrop.current=isBackdrop(event);}}
    onClick={event=>{if(startedOnBackdrop.current&&isBackdrop(event)&&!busy)onClose();}}>
    {children}
  </dialog>;
}

export function ActionDialog({
  title, description, confirmLabel, busyLabel, onConfirm, onClose, error, busy = false,
  intent = "neutral", icon: ActionIcon = intent==="danger"?Trash2:CircleHelp
}) {
  const id = useId();
  return <ModalFrame className={`action-dialog is-${intent}`} labelledBy={id} describedBy={description?`${id}-description`:undefined} onClose={onClose} busy={busy}>
    <div className="action-dialog-content">
      <div className="action-dialog-head">
        <span className="action-dialog-icon"><ActionIcon size={21} aria-hidden="true"/></span>
        <button type="button" className="icon-button action-dialog-close" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={17}/></button>
      </div>
      <h2 id={id}>{title}</h2>
      {description&&<p id={`${id}-description`}>{description}</p>}
      {error&&<p className="action-dialog-error" role="alert">{error}</p>}
    </div>
    <div className="modal-actions action-dialog-actions">
      <button className="secondary-button" type="button" onClick={onClose} data-dialog-focus disabled={busy}>Cancel</button>
      <button className="primary-button action-dialog-confirm" type="button" onClick={onConfirm} disabled={busy}>
        {busy&&<LoaderCircle size={16} className="spin" aria-hidden="true"/>}{busy?busyLabel||confirmLabel:confirmLabel}
      </button>
    </div>
  </ModalFrame>;
}

const ConfirmationContext = createContext(null);

export function ConfirmationProvider({ children }) {
  const [request, setRequest] = useState(null);
  const pending = useRef(null);
  const confirm = useCallback(options => {
    if(pending.current)return Promise.resolve(false);
    return new Promise(resolve=>{
      pending.current=resolve;
      setRequest(options);
    });
  }, []);
  const settle = value => {
    const resolve=pending.current;
    pending.current=null;
    setRequest(null);
    resolve?.(value);
  };
  useLayoutEffect(()=>()=>{pending.current?.(false);pending.current=null;},[]);

  return <ConfirmationContext.Provider value={confirm}>
    {children}
    {request&&<ActionDialog {...request} onConfirm={()=>settle(true)} onClose={()=>settle(false)}/>}
  </ConfirmationContext.Provider>;
}

export function useConfirmation() {
  return useContext(ConfirmationContext);
}
